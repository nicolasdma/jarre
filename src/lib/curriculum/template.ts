/**
 * The core curriculum of a track as a template: its phases in order, each
 * with its concepts (prerequisites, which resources teach them) and its core
 * resources (what they teach and require), plus an audit of the gaps.
 *
 * The rows come in one read (`data.content.coreCurriculum`): the route reads
 * as the signed-in user, the scripts as the service.
 */

import type { CoreCurriculum } from '@/data/ports/content';
import { dataFrom, type DataSource } from '@/lib/lessons/data-source';

type ResourceConceptLink = CoreCurriculum['resourceConcepts'][number];

export type CurriculumTemplate = {
  version: string;
  generatedAt: string;
  phases: CurriculumTemplatePhase[];
  stats: {
    phaseCount: number;
    conceptCount: number;
    resourceCount: number;
  };
};

export type CurriculumTemplatePhase = {
  phase: string;
  sortOrder: number;
  isPrimary: boolean;
  title: {
    es: string;
    en: string;
  };
  objective: {
    es: string;
    en: string;
  };
  outcomes: {
    es: string[];
    en: string[];
  };
  concepts: CurriculumTemplateConcept[];
  resources: CurriculumTemplateResource[];
};

export type CurriculumTemplateConcept = {
  id: string;
  name: string;
  canonicalDefinition: string;
  prerequisites: string[];
  taughtByResourceIds: string[];
};

export type CurriculumTemplateResource = {
  id: string;
  title: string;
  type: string;
  url: string | null;
  estimatedHours: number | null;
  sortOrder: number;
  teachesConceptIds: string[];
  prerequisiteConceptIds: string[];
};

export type CurriculumAuditReport = {
  generatedAt: string;
  summary: {
    phaseCount: number;
    conceptCount: number;
    resourceCount: number;
  };
  conceptsWithoutTeacher: Array<{
    phase: string;
    conceptId: string;
  }>;
  resourcesWithoutConceptMappings: Array<{
    phase: string;
    resourceId: string;
  }>;
  backwardConceptPrerequisites: Array<{
    conceptId: string;
    conceptPhase: string;
    prerequisiteId: string;
    prerequisitePhase: string;
  }>;
  backwardResourcePrerequisites: Array<{
    resourceId: string;
    resourcePhase: string;
    prerequisiteConceptId: string;
    prerequisiteConceptPhase: string;
  }>;
  duplicateCoreUrlsInPhase: Array<{
    phase: string;
    url: string;
    resourceIds: string[];
  }>;
};


function phaseToNumber(phase: string): number {
  const parsed = Number.parseFloat(phase);
  return Number.isFinite(parsed) ? parsed : Number.MAX_SAFE_INTEGER;
}

function defaultPhaseOutcomes(titleEs: string, titleEn: string): { es: string[]; en: string[] } {
  return {
    es: [`Demostrar dominio operativo en ${titleEs}.`],
    en: [`Demonstrate operational mastery in ${titleEn}.`],
  };
}


/**
 * The template of a track's core curriculum. `as` says who reads: the
 * signed-in user (the route) or the service (the scripts).
 */
export async function buildCoreCurriculumTemplate(
  source: DataSource,
  track: string = 'ai',
  as: 'user' | 'service' = 'user',
): Promise<CurriculumTemplate> {
  const data = dataFrom(source);
  const curriculum = as === 'service'
    ? await data.content.coreCurriculumForService(track)
    : await data.content.coreCurriculum(track);
  return curriculumTemplateFrom(curriculum);
}

/** The template from the curriculum's rows. */
export function curriculumTemplateFrom({
  phases: phaseMetadata,
  concepts,
  prerequisites: conceptPrereqs,
  resources,
  resourceConcepts,
}: CoreCurriculum): CurriculumTemplate {
  const conceptById = new Map(concepts.map((concept) => [concept.id, concept]));

  const conceptPrereqsByConceptId = new Map<string, string[]>();
  for (const prereq of conceptPrereqs) {
    const existing = conceptPrereqsByConceptId.get(prereq.concept_id) || [];
    existing.push(prereq.prerequisite_id);
    conceptPrereqsByConceptId.set(prereq.concept_id, existing);
  }

  const mappingsByResourceId = new Map<string, ResourceConceptLink[]>();
  for (const mapping of resourceConcepts) {
    const existing = mappingsByResourceId.get(mapping.resource_id) || [];
    existing.push(mapping);
    mappingsByResourceId.set(mapping.resource_id, existing);
  }

  const taughtByResourceByConceptId = new Map<string, Set<string>>();
  for (const resource of resources) {
    const mappings = mappingsByResourceId.get(resource.id) || [];
    for (const mapping of mappings) {
      if (mapping.is_prerequisite) continue;
      if (!taughtByResourceByConceptId.has(mapping.concept_id)) {
        taughtByResourceByConceptId.set(mapping.concept_id, new Set<string>());
      }
      taughtByResourceByConceptId.get(mapping.concept_id)?.add(resource.id);
    }
  }

  const phasesPresent = new Set<string>();
  for (const phase of phaseMetadata) phasesPresent.add(phase.phase);
  for (const concept of concepts) phasesPresent.add(concept.phase);
  for (const resource of resources) phasesPresent.add(resource.phase);

  const phaseMetaByPhase = new Map<string, (typeof phaseMetadata)[number]>(phaseMetadata.map((phase) => [phase.phase, phase]));

  const orderedPhases = [...phasesPresent]
    .sort((a, b) => {
      const metaA = phaseMetaByPhase.get(a);
      const metaB = phaseMetaByPhase.get(b);
      if (metaA && metaB) return metaA.sort_order - metaB.sort_order;
      return phaseToNumber(a) - phaseToNumber(b);
    });

  const phases: CurriculumTemplatePhase[] = orderedPhases.map((phase) => {
    const phaseMeta = phaseMetaByPhase.get(phase);

    const phaseConcepts = concepts
      .filter((concept) => concept.phase === phase)
      .map((concept): CurriculumTemplateConcept => ({
        id: concept.id,
        name: concept.name,
        canonicalDefinition: concept.canonical_definition,
        prerequisites: [...(conceptPrereqsByConceptId.get(concept.id) || [])].sort(),
        taughtByResourceIds: [...(taughtByResourceByConceptId.get(concept.id) || new Set<string>())].sort(),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    const phaseResources = resources
      .filter((resource) => resource.phase === phase)
      .map((resource): CurriculumTemplateResource => {
        const mappings = mappingsByResourceId.get(resource.id) || [];
        const teachesConceptIds = mappings
          .filter((mapping) => !mapping.is_prerequisite)
          .map((mapping) => mapping.concept_id)
          .filter((conceptId) => conceptById.has(conceptId))
          .sort();

        const prerequisiteConceptIds = mappings
          .filter((mapping) => mapping.is_prerequisite)
          .map((mapping) => mapping.concept_id)
          .filter((conceptId) => conceptById.has(conceptId))
          .sort();

        return {
          id: resource.id,
          title: resource.title,
          type: resource.type,
          url: resource.url,
          estimatedHours: resource.estimated_hours,
          sortOrder: resource.sort_order ?? 0,
          teachesConceptIds,
          prerequisiteConceptIds,
        };
      })
      .sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title));

    const titleEs = phaseMeta?.title_es || `Fase ${phase}`;
    const titleEn = phaseMeta?.title_en || `Phase ${phase}`;

    return {
      phase,
      sortOrder: phaseMeta?.sort_order ?? phaseToNumber(phase),
      isPrimary: phaseMeta?.is_primary ?? true,
      title: {
        es: titleEs,
        en: titleEn,
      },
      objective: {
        es: phaseMeta?.objective_es || `Objetivo curricular para fase ${phase}.`,
        en: phaseMeta?.objective_en || `Curriculum objective for phase ${phase}.`,
      },
      outcomes: {
        es: phaseMeta?.outcomes_es || defaultPhaseOutcomes(titleEs, titleEn).es,
        en: phaseMeta?.outcomes_en || defaultPhaseOutcomes(titleEs, titleEn).en,
      },
      concepts: phaseConcepts,
      resources: phaseResources,
    };
  });

  const conceptCount = phases.reduce((total, phase) => total + phase.concepts.length, 0);
  const resourceCount = phases.reduce((total, phase) => total + phase.resources.length, 0);

  return {
    version: 'core-template.v1',
    generatedAt: new Date().toISOString(),
    phases,
    stats: {
      phaseCount: phases.length,
      conceptCount,
      resourceCount,
    },
  };
}

export function auditCurriculumTemplate(template: CurriculumTemplate): CurriculumAuditReport {
  const conceptPhaseMap = new Map<string, string>();
  const resourcePhaseMap = new Map<string, string>();

  const conceptsWithoutTeacher: CurriculumAuditReport['conceptsWithoutTeacher'] = [];
  const resourcesWithoutConceptMappings: CurriculumAuditReport['resourcesWithoutConceptMappings'] = [];
  const backwardConceptPrerequisites: CurriculumAuditReport['backwardConceptPrerequisites'] = [];
  const backwardResourcePrerequisites: CurriculumAuditReport['backwardResourcePrerequisites'] = [];
  const duplicateCoreUrlsInPhase: CurriculumAuditReport['duplicateCoreUrlsInPhase'] = [];

  for (const phase of template.phases) {
    for (const concept of phase.concepts) {
      conceptPhaseMap.set(concept.id, phase.phase);
    }
    for (const resource of phase.resources) {
      resourcePhaseMap.set(resource.id, phase.phase);
    }
  }

  for (const phase of template.phases) {
    const byUrl = new Map<string, string[]>();

    for (const resource of phase.resources) {
      if (resource.teachesConceptIds.length === 0 && resource.prerequisiteConceptIds.length === 0) {
        resourcesWithoutConceptMappings.push({
          phase: phase.phase,
          resourceId: resource.id,
        });
      }

      for (const prerequisiteConceptId of resource.prerequisiteConceptIds) {
        const prerequisitePhase = conceptPhaseMap.get(prerequisiteConceptId);
        if (!prerequisitePhase) continue;
        if (phaseToNumber(prerequisitePhase) > phaseToNumber(phase.phase)) {
          backwardResourcePrerequisites.push({
            resourceId: resource.id,
            resourcePhase: phase.phase,
            prerequisiteConceptId,
            prerequisiteConceptPhase: prerequisitePhase,
          });
        }
      }

      if (resource.url) {
        const normalized = resource.url.trim().toLowerCase();
        const existing = byUrl.get(normalized) || [];
        existing.push(resource.id);
        byUrl.set(normalized, existing);
      }
    }

    for (const [url, resourceIds] of byUrl) {
      if (resourceIds.length > 1) {
        duplicateCoreUrlsInPhase.push({
          phase: phase.phase,
          url,
          resourceIds: resourceIds.sort(),
        });
      }
    }

    for (const concept of phase.concepts) {
      if (concept.taughtByResourceIds.length === 0) {
        conceptsWithoutTeacher.push({
          phase: phase.phase,
          conceptId: concept.id,
        });
      }

      for (const prerequisiteId of concept.prerequisites) {
        const prerequisitePhase = conceptPhaseMap.get(prerequisiteId);
        if (!prerequisitePhase) continue;

        if (phaseToNumber(prerequisitePhase) > phaseToNumber(phase.phase)) {
          backwardConceptPrerequisites.push({
            conceptId: concept.id,
            conceptPhase: phase.phase,
            prerequisiteId,
            prerequisitePhase,
          });
        }
      }
    }
  }

  const conceptCount = template.phases.reduce((total, phase) => total + phase.concepts.length, 0);
  const resourceCount = template.phases.reduce((total, phase) => total + phase.resources.length, 0);

  return {
    generatedAt: new Date().toISOString(),
    summary: {
      phaseCount: template.phases.length,
      conceptCount,
      resourceCount,
    },
    conceptsWithoutTeacher,
    resourcesWithoutConceptMappings,
    backwardConceptPrerequisites,
    backwardResourcePrerequisites,
    duplicateCoreUrlsInPhase,
  };
}

export function hasBlockingCurriculumIssues(report: CurriculumAuditReport): boolean {
  return (
    report.conceptsWithoutTeacher.length > 0 ||
    report.resourcesWithoutConceptMappings.length > 0 ||
    report.backwardConceptPrerequisites.length > 0 ||
    report.backwardResourcePrerequisites.length > 0 ||
    report.duplicateCoreUrlsInPhase.length > 0
  );
}
