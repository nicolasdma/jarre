import type { Metadata } from 'next';
import { getProfile, getSession } from '@/auth/session';
import { Header } from '@/components/header';
import { ForceGraphVisualization } from '@/components/system-viz/force-graph-visualization';
import { redirect } from 'next/navigation';
import type { Language } from '@/lib/translations';
import type { ConceptInput, ResourceInput, ResourceConceptLinkInput } from '@/components/system-viz/graph-types';
import type { ConceptRelationship, UserResourceType } from '@/types';

export const metadata: Metadata = {
  title: 'Mi Sistema — Jarre',
  description: 'Visualize your knowledge system and concept connections',
};

export default async function MiSistemaPage() {
  const { data, user } = await getSession();

  if (!user) redirect('/login');

  // One read for the graph (data.screens.miSistema); the language comes from the
  // profile the header reads too.
  const [profile, graph] = await Promise.all([getProfile(), data.screens.miSistema()]);

  const lang = (profile?.language === 'en' ? 'en' : 'es') satisfies Language;

  // Build prerequisite map
  const prereqMap = new Map<string, string[]>();
  for (const row of graph.prerequisites) {
    const existing = prereqMap.get(row.concept_id) ?? [];
    existing.push(row.prerequisite_id);
    prereqMap.set(row.concept_id, existing);
  }

  // Build mastery map (column is 'level', stored as string enum '0'-'4')
  const masteryMap = new Map<string, number>();
  for (const row of graph.progress) {
    masteryMap.set(row.concept_id, parseInt(row.level, 10) || 0);
  }

  // Build concept nodes
  const concepts: ConceptInput[] = graph.concepts.map((c) => ({
    id: c.id,
    name: c.name,
    phase: typeof c.phase === 'string' ? parseInt(c.phase, 10) : c.phase,
    masteryLevel: masteryMap.get(c.id) ?? 0,
    prerequisites: prereqMap.get(c.id) ?? [],
  }));

  // Build definitions map
  const definitions: Record<string, string> = {};
  for (const c of graph.concepts) {
    definitions[c.id] = c.canonical_definition;
  }

  // Build resource data
  const resources: ResourceInput[] = graph.resources.map((r) => ({
    id: r.id,
    title: r.title,
    type: r.type as UserResourceType,
    url: r.url,
  }));

  const resourceLinks: ResourceConceptLinkInput[] = graph.resourceLinks.map((rl) => ({
    userResourceId: rl.user_resource_id,
    conceptId: rl.concept_id,
    relevanceScore: rl.relevance_score ?? 0.5,
    relationship: (rl.relationship ?? 'relates') as ConceptRelationship,
  }));

  return (
    <div className="h-screen bg-[#050a15] flex flex-col overflow-hidden">
      <Header currentPage="mi-sistema" />

      <main className="flex-1 relative">
        <ForceGraphVisualization
          concepts={concepts}
          definitions={definitions}
          resources={resources}
          resourceLinks={resourceLinks}
          language={lang}
        />
      </main>
    </div>
  );
}
