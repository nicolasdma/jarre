'use client';

import { useState, useMemo, useCallback, useEffect, memo, useRef } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { InterviewMode } from '@/components/practice/interview-mode';
import { CodingProvider, useCoding } from '@/components/coding/coding-context';
import { CodingMock } from '@/components/coding/coding-mock';
import { SectionExercises } from '@/components/coding/section-exercises';
import { CodeTabsProvider } from '@/components/coding/code-tabs-context';
import { parseCodingConfig } from '@/lib/coding/format';
import { lessonHasCodeTabs } from '@/lib/lessons/code-tabs';
import {
  LessonPracticeProvider,
  PracticeNav,
  PracticeStep,
  SectionDrills,
  useLessonPractice,
  usePracticeProgress,
} from '@/components/practice/lesson-practice';
import { drillModeFromParam, type PracticeDrill } from '@/components/practice/types';
import { keyTermsFromInterview } from '@/lib/practice/key-terms';
import { drillAsksFromInterview } from '@/lib/practice/recall';
import { EvaluationFlow } from '@/app/evaluate/[resourceId]/evaluation-flow';
import { VoiceEvaluationFlow } from '@/components/voice/voice-evaluation-flow';
import { VoicePracticeFlow } from '@/components/voice/voice-practice-flow';
import type { PracticeResult } from '@/components/voice/use-unified-voice-session';
import { ConceptSection } from './concept-section';
import { SectionLabel } from '@/components/ui/section-label';
import { ScrollProgress } from './scroll-progress';
import { LearnTOC } from './learn-toc';
import { LessonOverview } from './lesson-overview';
import type { LessonOverview as LessonOverviewData } from '@/lib/lessons/lesson-overview';
import { useLessonScroll } from './use-lesson-scroll';
import { t, type Language } from '@/lib/translations';
import type { ReadingQuestion } from '@/app/learn/[resourceId]/reading-questions';
import { PracticeEvalStep } from './practice-eval-step';
import {
  latestLearnProgress,
  normalizeLearnStep,
  saveLearnProgress,
  tutorModeFromParam,
  type LearnProgress,
  type LearnStep,
  type SectionState,
  type PracticeEvalState,
  type TutorMode,
} from '@/lib/learn-progress';
import { TutorStep } from './tutor-step';
import { WhisperProvider } from '@/lib/whisper/whisper-context';
import { useTutorContext } from '@/lib/tutor-context';
import type { VoiceMode } from '@/lib/llm/voice-unified-prompt';
import { createLogger } from '@/lib/logger';
import { WhisperToggle } from './whisper-toggle';
import { extractYoutubeId } from '@/lib/utils/youtube';

const log = createLogger('LearnFlow');
import type { FigureRegistry } from '@/lib/figure-registry';
import type { InlineQuiz, VideoSegment, Exercise } from '@/types';
import { getExercisesForConcept } from '@/lib/exercises/registry';
import { StickyVideoPlayer } from './sticky-video-player';
import { VideoSeekProvider } from '@/lib/video-seek-context';

// ============================================================================
// Types
// ============================================================================

interface Section {
  id: string;
  conceptId: string;
  sectionTitle: string;
  contentMarkdown: string;
  sortOrder: number;
}

type Step = LearnStep;

const STEP_TO_TUTOR_MODE: Record<Step, VoiceMode> = {
  activate: 'freeform',
  learn: 'learning',
  apply: 'learning',
  // The Tutor step is 'practice' or 'eval' by its mode (tutorVoiceMode below).
  tutor: 'practice',
  // The interview runs its own voice session in the step itself.
  interview: 'freeform',
  coding: 'freeform',
};

interface EvalConcept {
  id: string;
  name: string;
  canonical_definition: string;
}

interface LearnFlowProps {
  language: Language;
  resourceId: string;
  resourceTitle: string;
  resourceType: string;
  resourceUrl?: string | null;
  sections: Section[];
  activateComponent: React.ReactNode;
  /** The lesson's own summary and a line per section, shown on the first step. */
  overview?: LessonOverviewData;
  playgroundHref?: string;
  playgroundLabel?: string;
  /**
   * Lessons with spoken-English drills: drills under each section, a Practice
   * step (APPLY) with every drill and mode, and the interview mock as the last
   * step, all in this view.
   */
  practice?: { drills: PracticeDrill[]; interviewConfig: unknown };
  concepts: EvalConcept[];
  userId: string;
  guidedQuestions?: ReadingQuestion[];
  initialProgress?: LearnProgress;
  figureRegistry?: FigureRegistry;
  quizzesBySectionId?: Record<string, InlineQuiz[]>;
  videoSegmentsBySectionId?: Record<string, VideoSegment[]>;
}

// ============================================================================
// Step indicator labels
// ============================================================================

const STEP_ORDER: Step[] = ['activate', 'learn', 'apply', 'tutor'];

const STEP_LABELS: Record<Step, { key: Parameters<typeof t>[0] }> = {
  activate: { key: 'learn.step.activate' },
  learn: { key: 'learn.step.learn' },
  apply: { key: 'learn.step.apply' },
  tutor: { key: 'learn.step.tutor' },
  interview: { key: 'learn.step.interview' },
  coding: { key: 'learn.step.coding' },
};

/**
 * What the learner does in each step, in one plain line: the first screen of a
 * lesson lists them, so the six names are explained before anyone has to guess.
 */
function stepDescription(step: Step, language: Language, lesson: { drills: boolean; presentation: boolean }): string {
  const es = language === 'es';
  switch (step) {
    case 'activate':
      return es ? 'De qué trata la lección y cómo está armada.' : 'What the lesson is about and how it is laid out.';
    case 'learn':
      return es
        ? 'Leés cada sección, con preguntas cortas para comprobar que la entendiste.'
        : 'You read each section, with short questions to check you understood it.';
    case 'apply':
      if (!lesson.drills) return es ? 'Probás lo aprendido en un entorno interactivo.' : 'You try what you learned in an interactive playground.';
      return es
        ? 'Decís cada respuesta en inglés, con su audio: escuchar, copiar, repetir entera o frase por frase, y responder sin mirar.'
        : 'You say each answer in English, with its audio: listen, copy, repeat whole or phrase by phrase, and answer without looking.';
    case 'tutor':
      return es
        ? 'Practicás los conceptos en voz alta con un tutor, o pasás a Evaluar para sacar un puntaje.'
        : 'You practice the concepts out loud with a tutor, or switch to Evaluate for a score.';
    case 'interview':
      if (lesson.presentation) {
        return es
          ? 'Un simulacro de la presentación, en inglés, con preguntas y un reporte de qué practicar.'
          : 'A rehearsal of the talk, in English, with questions and a report of what to practice.';
      }
      return es
        ? 'Un simulacro de la llamada, en inglés, con un reporte al final de qué practicar.'
        : 'A mock of the call, in English, with a report at the end of what to practice.';
    case 'coding':
      return es
        ? 'La ronda de código entera: el entrevistador te da un problema, vos codeás y explicás, y al final el informe.'
        : 'The whole coding round: the interviewer gives you a problem, you code and explain, and a scorecard at the end.';
  }
}

const STEP_ORDER_WITH_INTERVIEW: Step[] = [...STEP_ORDER, 'interview'];
const STEP_ORDER_WITH_CODING: Step[] = [...STEP_ORDER_WITH_INTERVIEW, 'coding'];
/** A mock job lesson (an interview block, no drills): read the posting, then the call. */
const STEP_ORDER_INTERVIEW_ONLY: Step[] = ['activate', 'learn', 'interview'];

// Question type labels/colors (duplicated from reading-questions to avoid circular dependency)
const Q_TYPE_LABELS: Record<string, string> = {
  tradeoff: 'Trade-off',
  why: 'Por qué',
  connection: 'Conexión',
  error_detection: 'Detección de Error',
  design_decision: 'Decisión de Diseño',
};

const Q_TYPE_COLORS: Record<string, string> = {
  tradeoff: 'bg-amber-50 text-amber-700',
  why: 'bg-blue-50 text-blue-700',
  connection: 'bg-purple-50 text-purple-700',
  error_detection: 'bg-red-50 text-red-700',
  design_decision: 'bg-green-50 text-green-700',
};

// ============================================================================
// ConceptSection wrapper — stabilizes callbacks to prevent re-renders
// ============================================================================

interface ConceptSectionWrapperProps {
  section: Section;
  index: number;
  language: Language;
  activeSection: number;
  onComplete: (index: number) => void;
  onActivate: (index: number) => void;
  initialState?: SectionState;
  onStateChange: (conceptId: string, state: SectionState) => void;
  figureRegistry?: FigureRegistry;
  quizzesBySectionId?: Record<string, InlineQuiz[]>;
  videoSegmentsBySectionId?: Record<string, VideoSegment[]>;
  exercises?: Exercise[];
}

const ConceptSectionWrapper = memo(function ConceptSectionWrapper({
  section,
  index,
  language,
  activeSection,
  onComplete,
  onActivate,
  initialState,
  onStateChange,
  figureRegistry,
  quizzesBySectionId,
  videoSegmentsBySectionId,
  exercises,
}: ConceptSectionWrapperProps) {
  const handleComplete = useCallback(() => onComplete(index), [onComplete, index]);
  // Stable per concept, so the memoized section does not re-render on practice clicks.
  const drills = useMemo(
    () => (
      <>
        <SectionDrills conceptId={section.conceptId} />
        <SectionExercises conceptId={section.conceptId} />
      </>
    ),
    [section.conceptId],
  );
  const handleActivate = useCallback(() => onActivate(index), [onActivate, index]);
  const handleStateChange = useCallback(
    (state: SectionState) => onStateChange(section.id, state),
    [onStateChange, section.id]
  );

  return (
    // The handle the lesson's scroll memory measures from (use-lesson-scroll.ts).
    <div data-learn-section={section.id}>
    <ConceptSection
      section={section}
      language={language}
      isActive={index === activeSection}
      onComplete={handleComplete}
      onActivate={handleActivate}
      initialState={initialState}
      onStateChange={handleStateChange}
      figureRegistry={figureRegistry}
      inlineQuizzes={quizzesBySectionId?.[section.id]}
      videoSegments={videoSegmentsBySectionId?.[section.id]}
      exercises={exercises}
      afterContent={drills}
      number={index + 1}
    />
    </div>
  );
});

ConceptSectionWrapper.displayName = 'ConceptSectionWrapper';

// ============================================================================
// Sticky header — owns scroll state to avoid re-rendering siblings
// ============================================================================

interface StickyHeaderProps {
  language: Language;
  resourceId: string;
  currentStep: Step;
  resourceTitle: string;
  activeSection: number;
  sectionsCount: number;
  steps: Step[];
  stepLabels?: Partial<Record<Step, string>>;
  onStepChange: (step: Step) => void;
  onTocOpen: () => void;
}

function StickyHeader({
  language,
  resourceId,
  currentStep,
  resourceTitle,
  activeSection,
  sectionsCount,
  steps,
  stepLabels,
  onStepChange,
  onTocOpen,
}: StickyHeaderProps) {
  const [scrolledPast200, setScrolledPast200] = useState(false);

  useEffect(() => {
    if (currentStep !== 'learn') {
      setScrolledPast200(false);
      return;
    }
    const handleScroll = () => {
      setScrolledPast200(window.scrollY > 200);
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, [currentStep]);

  const isFocusMode = currentStep === 'learn' && scrolledPast200;

  return (
    // Solid, not a 90% wash with backdrop blur: the blur was re-filtered on every scroll frame.
    <div data-lesson-header className={`sticky top-0 z-50 border-b border-j-border bg-j-bg transition-all duration-300 ${
      isFocusMode ? 'py-0' : ''
    }`}>
      <div className={`mx-auto flex max-w-6xl items-center justify-between px-4 sm:px-8 transition-all duration-300 ${
        isFocusMode ? 'py-2' : 'py-4'
      }`}>
        <Link
          href="/library"
          className={`relative shrink-0 whitespace-nowrap text-j-text-tertiary hover:text-j-text transition-all duration-300 after:absolute after:-inset-3 after:content-[''] ${
            isFocusMode ? 'text-xs' : 'text-sm'
          }`}
        >
          ← {isFocusMode ? '' : t('learn.backToLibrary', language)}
        </Link>

        {/* Step indicators: visible sm-lg only. Seven steps do not fit a 768px tablet: the row scrolls sideways instead of wrapping into the header. */}
        <div className="hidden sm:flex lg:hidden mx-4 min-w-0 items-center gap-1 overflow-x-auto whitespace-nowrap">
          {steps.map((step, i) => {
            const isActive = step === currentStep;
            const isPast =
              steps.indexOf(step) < steps.indexOf(currentStep);

            return (
              <div key={step} className="flex items-center">
                {i > 0 && (
                  <span className="text-j-border-dot mx-1.5">·</span>
                )}
                <button
                  onClick={() => onStepChange(step)}
                  className={`font-mono text-[10px] tracking-[0.15em] uppercase transition-colors ${
                    isActive
                      ? 'text-j-text font-medium'
                      : isPast
                        ? 'text-j-accent hover:text-j-text'
                        : 'text-j-text-tertiary hover:text-j-text-secondary'
                  }`}
                >
                  {stepLabels?.[step] ?? t(STEP_LABELS[step].key, language)}
                </button>
              </div>
            );
          })}
        </div>

        {/* Whisper toggle — disabled, feature toggled off */}
        {/* <WhisperToggle language={language} /> */}

        <div className="flex shrink-0 items-center gap-3">
          {/* Resource title + step info on desktop (lg+) */}
          <div className="hidden lg:flex items-center gap-3">
            <span className="font-mono text-[10px] text-j-text-tertiary truncate max-w-[300px]">
              {resourceTitle}
            </span>
            <span className="text-j-border">·</span>
            <span className="font-mono text-[10px] tracking-[0.15em] text-j-text-tertiary uppercase">
              {stepLabels?.[currentStep] ?? t(STEP_LABELS[currentStep].key, language)}
            </span>
            {currentStep === 'learn' && (
              <span className="font-mono text-[10px] text-j-text-tertiary">
                {activeSection + 1}/{sectionsCount}
              </span>
            )}
          </div>
          {/* The feed: the same lesson as a relaxed scroll of cards, on every screen. */}
          <Link
            href={`/learn/${encodeURIComponent(resourceId)}/feed`}
            className="relative flex min-h-[32px] items-center whitespace-nowrap border border-j-border px-2 sm:px-2.5 after:absolute after:inset-x-0 after:-inset-y-1.5 after:content-[''] font-mono text-[10px] uppercase tracking-[0.15em] text-j-text-secondary transition-colors hover:border-j-text hover:text-j-text"
          >
            {t('learn.feedMode', language)}
          </Link>
          <button
            onClick={onTocOpen}
            className="lg:hidden flex items-center gap-2 min-h-[44px] group"
            aria-label={language === 'es' ? 'Pasos y secciones' : 'Table of contents'}
          >
            {/* The word next to the three lines: on a phone this is the only way to the steps. */}
            <span className="font-mono text-[10px] uppercase tracking-[0.15em] text-j-text-tertiary group-hover:text-j-text transition-colors">
              {language === 'es' ? 'Pasos' : 'Steps'}
            </span>
            <span className="flex w-5 flex-col gap-1.5">
              <span className="block w-5 h-px bg-j-text-tertiary group-hover:bg-j-text transition-all duration-200" />
              <span className="block w-5 h-px bg-j-text-tertiary group-hover:bg-j-text transition-all duration-200" />
              <span className="block w-5 h-px bg-j-text-tertiary group-hover:bg-j-text transition-all duration-200" />
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// Component
// ============================================================================

/**
 * Steps a deep link can open: `?step=interview`, `?step=practice&drill=<slug>&mode=<mode>`,
 * `?step=tutor&mode=evaluate`. The old `?step=practice-eval` and `?step=evaluate` open the Tutor
 * step in their mode.
 */
function stepFromParam(value: string | null): { step: Step; tutorMode?: TutorMode } | null {
  if (value === 'practice' || value === 'drills') return { step: 'apply' };
  return normalizeLearnStep(value);
}

export function LearnFlow(props: LearnFlowProps) {
  const params = useSearchParams();
  const linked = stepFromParam(params.get('step'));
  const linkedStep = linked?.step ?? null;
  const linkedMode = params.get('mode');
  const linkedTutorMode = linked?.step === 'tutor' ? (linked.tutorMode ?? tutorModeFromParam(linkedMode)) : null;
  const interviewConfig = props.practice?.interviewConfig;
  const keyTerms = useMemo(() => keyTermsFromInterview(interviewConfig), [interviewConfig]);
  const asks = useMemo(() => drillAsksFromInterview(interviewConfig), [interviewConfig]);
  const coding = useMemo(() => parseCodingConfig(interviewConfig), [interviewConfig]);
  const codingDrills = useMemo(
    () => (props.practice?.drills ?? []).map((d) => ({ slug: d.slug, title: d.title, textEn: d.textEn })),
    [props.practice],
  );
  const flow = (
    <CodeTabsProvider enabled={lessonHasCodeTabs(props.resourceId)}>
      <LearnFlowInner {...props} linkedStep={linkedStep} linkedTutorMode={linkedTutorMode} />
    </CodeTabsProvider>
  );
  if (!props.practice?.drills.length) return flow;
  const withCoding = coding ? (
    <CodingProvider resourceId={props.resourceId} config={coding} drills={codingDrills}>
      {flow}
    </CodingProvider>
  ) : (
    flow
  );
  return (
    <LessonPracticeProvider
      resourceId={props.resourceId}
      drills={props.practice.drills}
      keyTerms={keyTerms}
      asks={asks}
      sections={props.sections.map((s) => ({ conceptId: s.conceptId, title: s.sectionTitle }))}
      initialSlug={params.get('drill')}
      initialMode={drillModeFromParam(linkedMode)}
    >
      {withCoding}
    </LessonPracticeProvider>
  );
}

function LearnFlowInner({
  language,
  resourceId,
  resourceTitle,
  resourceType,
  resourceUrl,
  sections,
  activateComponent,
  overview,
  playgroundHref,
  playgroundLabel,
  practice: practiceData,
  linkedStep,
  linkedTutorMode,
  concepts,
  userId,
  guidedQuestions,
  initialProgress: serverProgress,
  figureRegistry,
  quizzesBySectionId,
  videoSegmentsBySectionId,
}: LearnFlowProps & { linkedStep: Step | null; linkedTutorMode: TutorMode | null }) {
  // What this page saved since (back from the feed shows the cached page, with the progress it was first loaded with).
  const [initialProgress] = useState(() => latestLearnProgress(resourceId) ?? serverProgress);
  const practice = useLessonPractice();
  const practiceProgress = usePracticeProgress();
  const hasPractice = !!practice;
  // An interview block without drills (a mock job lesson): the interview mock as the last step, no drills.
  const interviewOnly = !hasPractice && !!practiceData?.interviewConfig;
  const hasCoding = !!useCoding();
  const steps = hasPractice
    ? (hasCoding ? STEP_ORDER_WITH_CODING : STEP_ORDER_WITH_INTERVIEW)
    : interviewOnly ? STEP_ORDER_INTERVIEW_ONLY : STEP_ORDER;
  // A saved 'practice-eval' or 'evaluate' (before the Tutor step) opens the Tutor step in its mode.
  const savedStep = normalizeLearnStep(initialProgress?.currentStep) ?? { step: 'activate' as Step };
  const [currentStep, setCurrentStep] = useState<Step>(() => {
    if (linkedStep && steps.includes(linkedStep)) return linkedStep;
    return steps.includes(savedStep.step) ? savedStep.step : 'tutor';
  });
  // Practice is the default; a link, an old saved step, or a saved step this lesson lacks picks the evaluation.
  const [tutorMode, setTutorMode] = useState<TutorMode>(() => {
    if (linkedStep && steps.includes(linkedStep)) return linkedTutorMode ?? 'practice';
    if (!steps.includes(savedStep.step)) return 'evaluate';
    return savedStep.tutorMode ?? 'practice';
  });
  const [activeSection, setActiveSection] = useState(
    initialProgress?.activeSection ?? 0
  );
  const [completedSections, setCompletedSections] = useState<Set<number>>(
    new Set(initialProgress?.completedSections ?? [])
  );
  const [sectionState, setSectionState] = useState<Record<string, SectionState>>(
    initialProgress?.sectionState ?? {}
  );
  const [practiceEvalState, setPracticeEvalState] = useState<PracticeEvalState>(
    initialProgress?.practiceEvalState ?? { answers: {}, currentScaffoldLevel: 1 }
  );
  const [visitedSteps, setVisitedSteps] = useState<Set<Step>>(() => {
    const saved = initialProgress?.visitedSteps ?? [initialProgress?.currentStep ?? 'activate'];
    return new Set(saved.flatMap((s) => normalizeLearnStep(s)?.step ?? []));
  });
  const [tocOpen, setTocOpen] = useState(false);

  // Sticky video player: extract videoId from first available segment
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const youtubeVideoId = useMemo(() => {
    if (!videoSegmentsBySectionId) return null;
    for (const segments of Object.values(videoSegmentsBySectionId)) {
      if (segments.length > 0) return segments[0].youtubeVideoId;
    }
    return extractYoutubeId(resourceUrl ?? null);
  }, [videoSegmentsBySectionId, resourceUrl]);
  const allVideoSegments = useMemo(() => {
    if (!videoSegmentsBySectionId) return [];
    return Object.values(videoSegmentsBySectionId).flat();
  }, [videoSegmentsBySectionId]);

  // Announce tutor context for sidebar voice session
  const { setOverride } = useTutorContext();
  /** The section tutor's "Ir a la sección N" (navigateToSection is declared below). */
  const goToSectionRef = useRef<(index: number) => void>(() => {});
  const tutorVoiceMode: VoiceMode =
    currentStep === 'tutor' ? (tutorMode === 'evaluate' ? 'eval' : 'practice') : STEP_TO_TUTOR_MODE[currentStep];
  useEffect(() => {
    log.info(`[TutorOverride] Setting override: mode=${tutorVoiceMode}, step=${currentStep}, resourceId=${resourceId}, concepts=${concepts.length}, title=${resourceTitle}`);
    setOverride({
      mode: tutorVoiceMode,
      resourceId,
      concepts: concepts.map((c) => ({
        id: c.id,
        name: c.name,
        definition: c.canonical_definition,
      })),
      resourceTitle,
      sectionId: sections[activeSection]?.id,
      sectionContent: sections[activeSection]?.contentMarkdown,
      sectionTitle: sections[activeSection]?.sectionTitle,
      lessonSections: sections.map((s) => ({ id: s.id, conceptId: s.conceptId, title: s.sectionTitle, content: s.contentMarkdown })),
      goToSection: (index: number) => goToSectionRef.current(index),
    });
  }, [resourceId, concepts, resourceTitle, setOverride, currentStep, tutorVoiceMode, sections, activeSection]);

  // Clear override on unmount (separate effect to avoid re-running cleanup on step change)
  useEffect(() => {
    return () => {
      log.info('[TutorOverride] Clearing override (unmount)');
      setOverride(null);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Evaluation mode: voice (default) or text fallback
  const [evalMode, setEvalMode] = useState<'voice' | 'text'>('voice');

  // Practice mode: voice (default) or text fallback
  const [practiceMode, setPracticeMode] = useState<'voice' | 'text'>('voice');

  // Last persisted practice result
  const [lastPracticeResult, setLastPracticeResult] = useState<PracticeResult | null>(null);
  const [lastPracticeDate, setLastPracticeDate] = useState<string | null>(null);

  useEffect(() => {
    if (currentStep !== 'tutor' || tutorMode !== 'practice') return;
    fetch(`/api/voice/practice-result?resourceId=${resourceId}`)
      .then((res) => res.ok ? res.json() : null)
      .then((data) => {
        if (data?.practiceResult) {
          setLastPracticeResult(data.practiceResult);
          setLastPracticeDate(data.completedAt ?? null);
        }
      })
      .catch(() => {});
  }, [currentStep, tutorMode, resourceId]);

  const allSectionsComplete = useMemo(
    () => sections.every((_, i) => completedSections.has(i)),
    [completedSections, sections]
  );

  /** Build the current progress snapshot for persistence */
  const buildProgress = useCallback(
    (overrides?: Partial<{
      step: Step;
      section: number;
      completed: Set<number>;
      state: Record<string, SectionState>;
      practiceEval: PracticeEvalState;
      visited: Set<Step>;
    }>): LearnProgress => ({
      currentStep: overrides?.step ?? currentStep,
      activeSection: overrides?.section ?? activeSection,
      completedSections: Array.from(overrides?.completed ?? completedSections),
      visitedSteps: Array.from(overrides?.visited ?? visitedSteps),
      sectionState: overrides?.state ?? sectionState,
      practiceEvalState: overrides?.practiceEval ?? practiceEvalState,
    }),
    [currentStep, activeSection, completedSections, visitedSteps, sectionState, practiceEvalState]
  );

  /** Persist + update step, marking current step as visited */
  const changeStep = useCallback(
    (step: Step) => {
      setVisitedSteps((prev) => {
        const next = new Set(prev);
        next.add(currentStep); // mark departing step as visited
        next.add(step);        // mark arriving step as visited
        setCurrentStep(step);
        saveLearnProgress(resourceId, buildProgress({ step, visited: next }));
        return next;
      });
    },
    [resourceId, buildProgress, currentStep]
  );

  /** The Tutor step in one of its modes: from another step it is a step change, inside it only the mode changes. */
  const openTutor = useCallback(
    (mode: TutorMode) => {
      setTutorMode(mode);
      if (currentStep !== 'tutor') changeStep('tutor');
    },
    [currentStep, changeStep],
  );

  /** From the lesson's first screen: straight to one section of the reading (one save, with both changes). */
  const openSection = useCallback(
    (index: number) => {
      const visited = new Set(visitedSteps).add(currentStep).add('learn');
      setActiveSection(index);
      setVisitedSteps(visited);
      setCurrentStep('learn');
      saveLearnProgress(resourceId, buildProgress({ step: 'learn', section: index, visited }));
    },
    [resourceId, buildProgress, currentStep, visitedSteps],
  );

  // Keep the place in the URL, so a reload or a shared link opens the same step
  // (and, in Practice, the same drill and mode).
  const selectedDrill = practice?.selectedSlug ?? null;
  const drillMode = practice?.mode ?? null;
  // The Tutor step keeps its mode there too (`?step=tutor&mode=evaluate`), in every lesson.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!hasPractice) {
      // Lessons without drills only write the Tutor step, and clear it (or an old tutor link) on leaving.
      if (currentStep === 'tutor') {
        url.searchParams.set('step', 'tutor');
        url.searchParams.set('mode', tutorMode);
      } else if (normalizeLearnStep(url.searchParams.get('step'))?.step === 'tutor') {
        url.searchParams.delete('step');
        url.searchParams.delete('mode');
      } else {
        return;
      }
      window.history.replaceState(null, '', url);
      return;
    }
    url.searchParams.set('step', currentStep === 'apply' ? 'practice' : currentStep);
    if (currentStep === 'apply' && selectedDrill && drillMode) {
      url.searchParams.set('drill', selectedDrill);
      url.searchParams.set('mode', drillMode);
    } else if (currentStep === 'tutor') {
      url.searchParams.delete('drill');
      url.searchParams.set('mode', tutorMode);
    } else {
      url.searchParams.delete('drill');
      url.searchParams.delete('mode');
    }
    window.history.replaceState(null, '', url);
  }, [hasPractice, currentStep, tutorMode, selectedDrill, drillMode]);

  const interviewLesson = useMemo(
    () => ({
      title: resourceTitle,
      sections: sections.map((s) => ({ title: s.sectionTitle, content: s.contentMarkdown })),
      drills: (practiceData?.drills ?? []).map((d) => ({ slug: d.slug, title: d.title, text_en: d.textEn })),
    }),
    [resourceTitle, sections, practiceData],
  );
  // A presentation lesson (interview `mode: 'presentation'`) rehearses a talk, not a call.
  const isPresentation = (practiceData?.interviewConfig as { mode?: unknown } | null | undefined)?.mode === 'presentation';
  const stepLabels = useMemo(
    (): Partial<Record<Step, string>> | undefined =>
      hasPractice
        ? {
            apply: t('learn.step.drills', language),
            ...(isPresentation ? { interview: language === 'es' ? 'Simulacro' : 'Rehearsal' } : {}),
          }
        : undefined,
    [hasPractice, language, isPresentation],
  );
  const stepNotes: Partial<Record<Step, string>> | undefined = practiceProgress ? { apply: `${practiceProgress.done}/${practiceProgress.total}` } : undefined;

  /** Called by ConceptSection when its state changes */
  const handleSectionStateChange = useCallback(
    (conceptId: string, state: SectionState) => {
      setSectionState((prev) => {
        const next = { ...prev, [conceptId]: state };
        // Fire-and-forget save with the new section state
        saveLearnProgress(resourceId, buildProgress({ state: next }));
        return next;
      });
    },
    [resourceId, buildProgress]
  );

  const { toSectionHeading } = useLessonScroll({
    lessonId: resourceId,
    // Each Tutor mode keeps its own place, as when they were two steps.
    step: currentStep === 'tutor' ? `tutor-${tutorMode}` : currentStep,
    sectionId: sections[activeSection]?.id ?? null,
  });

  const navigateToSection = useCallback(
    (index: number) => {
      // The open one again (its entry in the table of contents): back to its heading.
      if (index === activeSection) {
        toSectionHeading();
        return;
      }
      setActiveSection(index);
      saveLearnProgress(resourceId, buildProgress({ section: index }));
    },
    [resourceId, buildProgress, activeSection, toSectionHeading]
  );
  useEffect(() => {
    goToSectionRef.current = navigateToSection;
  }, [navigateToSection]);

  const handleSectionComplete = useCallback(
    (index: number) => {
      setCompletedSections((prev) => {
        const next = new Set(prev);
        next.add(index);

        const nextActiveSection =
          index < sections.length - 1 ? index + 1 : activeSection;
        setActiveSection(nextActiveSection);

        saveLearnProgress(
          resourceId,
          buildProgress({ completed: next, section: nextActiveSection })
        );
        return next;
      });
    },
    [sections.length, activeSection, resourceId, buildProgress]
  );

  return (
    <WhisperProvider activeStep={currentStep}>
    <div className="min-h-screen bg-j-bg">
      <ScrollProgress />

      {/* Sticky step navigator — owns its own scroll state */}
      <StickyHeader
        language={language}
        resourceId={resourceId}
        currentStep={currentStep}
        resourceTitle={resourceTitle}
        activeSection={activeSection}
        sectionsCount={sections.length}
        steps={steps}
        stepLabels={stepLabels}
        onStepChange={changeStep}
        onTocOpen={() => setTocOpen(true)}
      />

      {/* TOC sidebar (fixed, doesn't affect content flow) */}
      <LearnTOC
          language={language}
          sections={sections}
          activeSection={activeSection}
          completedSections={completedSections}
          currentStep={currentStep}
          visitedSteps={visitedSteps}
          steps={steps}
          stepLabels={stepLabels}
          stepNotes={stepNotes}
          practiceNav={hasPractice ? <PracticeNav onPick={(slug) => practice?.select(slug)} /> : undefined}
          onSectionClick={navigateToSection}
          onStepClick={(step) => changeStep(step)}
          mobileOpen={tocOpen}
          onMobileOpenChange={setTocOpen}
        />

      {/* STEP 3: PLAYGROUND — Full-width, no padding (lessons with drills practice inline below) */}
      {currentStep === 'apply' && !hasPractice && (
        <div className="lg:ml-[220px]">
          {playgroundHref ? (
            <iframe
              src={`${playgroundHref}?embed=1`}
              className="w-full border-0"
              style={{ height: 'calc(100vh - 57px)' }}
              title={playgroundLabel || 'Playground'}
              allow="microphone; autoplay"
            />
          ) : (
            <div className="flex items-center justify-center" style={{ height: 'calc(100vh - 57px)' }}>
              <div className="text-center">
                <p className="font-mono text-[10px] tracking-[0.2em] text-j-text-tertiary uppercase mb-2">
                  Playground
                </p>
                <p className="text-sm text-j-text-secondary">
                  {language === 'es'
                    ? 'No hay playground disponible para este recurso.'
                    : 'No playground available for this resource.'}
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* LIVE CODING — the timed mock with the voice interviewer; wide: editor, problem and guide side by side */}
      {currentStep === 'coding' && hasCoding && (
        <div className="px-4 sm:px-8 lg:pl-[220px] lg:pr-0">
          <CodingMock
            resourceTitle={resourceTitle}
            onPracticeDrill={(slug) => {
              practice?.select(slug, 'repeat');
              changeStep('apply');
            }}
          />
        </div>
      )}

      {/* Step content — centered in the band to the right of the 220px fixed TOC (the right tutor panel was removed) */}
      <div className={`max-w-3xl px-4 sm:px-8 mx-auto lg:ml-[calc(50vw-274px)] ${currentStep === 'apply' && !hasPractice ? 'hidden' : ''}`}>
        {/* STEP 3 with drills: PRACTICE — every answer of the call, every mode */}
        {currentStep === 'apply' && hasPractice && <PracticeStep onInterview={() => changeStep('interview')} />}

        {/* STEP 6: INTERVIEW — the mock call, last: everything learned, out loud, in English */}
        {currentStep === 'interview' && (hasPractice || interviewOnly) && (
          <div className="py-8 sm:py-16">
            <InterviewMode
              resourceId={resourceId}
              resourceTitle={resourceTitle}
              lesson={interviewLesson}
              interviewConfig={practiceData?.interviewConfig ?? null}
              onPracticeDrill={(slug) => {
                practice?.select(slug, 'repeat');
                changeStep('apply');
              }}
            />
            {hasCoding && (
              <div className="mt-10 border-t border-j-border pt-8 text-center sm:mt-16 sm:pt-12">
                <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.2em] text-j-text-tertiary">
                  {language === 'es' ? 'Último paso' : 'Last step'}
                </p>
                <p className="mx-auto mb-6 max-w-md text-sm text-j-text-secondary">
                  {language === 'es'
                    ? 'La ronda entera: el entrevistador te presenta un problema, vos codeás y explicás, y al final el informe escrito.'
                    : 'The whole round: the interviewer presents a problem, you code and explain, and a written scorecard at the end.'}
                </p>
                <button
                  onClick={() => changeStep('coding')}
                  className="min-h-[44px] bg-j-accent px-6 py-2.5 font-mono text-[10px] uppercase tracking-[0.15em] text-j-text-on-accent transition-colors hover:bg-j-accent-hover"
                >
                  {language === 'es' ? 'Simulacro de coding en vivo' : 'Live coding mock'} →
                </button>
              </div>
            )}
          </div>
        )}

        {/* STEP 1: ACTIVATE — Advance organizer */}
        {currentStep === 'activate' && (
          <div>
            {/* A hand-made chapter brings its own side padding: on a phone it replaces the step's, it does not add to it. */}
            {activateComponent && <div className="max-sm:-mx-4">{activateComponent}</div>}

            {/* The lesson at a glance: what it covers and what each step is for */}
            <LessonOverview
              language={language}
              title={resourceTitle}
              overview={overview ?? { summary: null, sectionBlurbs: {} }}
              sections={
                activateComponent
                  ? []
                  : sections.map((s, i) => ({ title: s.sectionTitle, complete: completedSections.has(i) }))
              }
              steps={steps.map((step) => ({
                id: step,
                label: stepLabels?.[step] ?? t(STEP_LABELS[step].key, language),
                description: stepDescription(step, language, { drills: hasPractice, presentation: isPresentation }),
                note: stepNotes?.[step],
                visited: visitedSteps.has(step),
              }))}
              currentStepId="activate"
              onSection={openSection}
              onStep={(id) => changeStep(id as Step)}
            />

            {/* CTA to learn */}
            <div className="pb-10 text-center sm:pb-16">
              <div className="border-t border-j-border pt-8 sm:pt-12">
                <p className="font-mono text-[10px] tracking-[0.2em] text-j-text-tertiary uppercase mb-4">
                  {language === 'es' ? 'Siguiente paso' : 'Next step'}
                </p>
                <button
                  onClick={() => changeStep('learn')}
                  className="max-sm:min-h-[44px] font-mono text-[10px] tracking-[0.15em] bg-j-accent text-j-text-on-accent px-6 py-2.5 uppercase hover:bg-j-accent-hover transition-colors"
                >
                  {t('learn.step.learn', language)} →
                </button>
              </div>
            </div>
          </div>
        )}

        {/* STEP 2: LEARN — Concept sections with pre-q + content + post-test */}
        {currentStep === 'learn' && (
          <VideoSeekProvider iframeRef={iframeRef} videoSegments={allVideoSegments}>
          <div className="py-8 sm:py-16">
            <header className="mb-8 sm:mb-12 lg:hidden">
              {/* Step label + nav arrows — hidden on lg+ where sidebar covers this */}
              <div className="flex items-center justify-between mb-4">
                <SectionLabel className="mb-0">
                  {t('learn.step.learn', language)}
                </SectionLabel>

                {/* Section nav arrows */}
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => navigateToSection(activeSection - 1)}
                    disabled={activeSection === 0}
                    aria-label={language === 'es' ? 'Sección anterior' : 'Previous section'}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center font-mono text-sm text-j-text-tertiary hover:text-j-text transition-colors disabled:opacity-30 disabled:cursor-default"
                  >
                    ←
                  </button>
                  <span className="font-mono text-[10px] text-j-text-tertiary">
                    {activeSection + 1} {t('learn.section.of', language)}{' '}
                    {sections.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => navigateToSection(activeSection + 1)}
                    disabled={activeSection === sections.length - 1}
                    aria-label={language === 'es' ? 'Sección siguiente' : 'Next section'}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center font-mono text-sm text-j-text-tertiary hover:text-j-text transition-colors disabled:opacity-30 disabled:cursor-default"
                  >
                    →
                  </button>
                </div>
              </div>

              {/* Section progress */}
              <div className="flex items-center gap-2">
                {sections.map((section, i) => (
                  <button
                    key={section.id}
                    type="button"
                    onClick={() => navigateToSection(i)}
                    aria-label={`${i + 1}. ${section.sectionTitle}`}
                    aria-current={i === activeSection ? 'step' : undefined}
                    className="flex-1 py-2.5 hover:opacity-80"
                  >
                    {/* A 4px bar inside a 24px target. */}
                    <span
                      aria-hidden
                      className={`block h-1 w-full transition-colors ${
                        completedSections.has(i)
                          ? 'bg-j-accent'
                          : i === activeSection
                            ? 'bg-j-warm'
                            : 'bg-j-border'
                      }`}
                    />
                  </button>
                ))}
              </div>
            </header>

            {/* Video player — inline at the top when video exists */}
            {youtubeVideoId && (
              <StickyVideoPlayer ref={iframeRef} youtubeVideoId={youtubeVideoId} />
            )}

            {/* Concept sections */}
            <div className="space-y-4">
              {sections.map((section, i) => (
                <ConceptSectionWrapper
                  key={section.id}
                  section={section}
                  index={i}
                  language={language}
                  activeSection={activeSection}
                  onComplete={handleSectionComplete}
                  onActivate={navigateToSection}
                  initialState={sectionState[section.id]}
                  onStateChange={handleSectionStateChange}
                  figureRegistry={figureRegistry}
                  quizzesBySectionId={quizzesBySectionId}
                  videoSegmentsBySectionId={videoSegmentsBySectionId}
                  exercises={getExercisesForConcept(section.conceptId)}
                />
              ))}
            </div>

            {/* CTA to Apply */}
            {allSectionsComplete && (
              <div className="mt-8 pt-8 sm:mt-12 sm:pt-12 border-t border-j-border text-center">
                <p className="font-mono text-[10px] tracking-[0.2em] text-j-text-tertiary uppercase mb-2">
                  {t('learn.section.complete', language)}
                </p>
                <p className="text-sm text-j-text-secondary mb-6">
                  {language === 'es'
                    ? 'Has completado todas las secciones de este capítulo.'
                    : 'You have completed all sections in this chapter.'}
                </p>
                <button
                  onClick={() => changeStep(interviewOnly ? 'interview' : 'apply')}
                  className="max-sm:min-h-[44px] font-mono text-[10px] tracking-[0.15em] bg-j-accent text-j-text-on-accent px-6 py-2.5 uppercase hover:bg-j-accent-hover transition-colors"
                >
                  {interviewOnly
                    ? (language === 'es' ? 'Continuar a la entrevista' : 'Continue to the interview')
                    : hasPractice ? (language === 'es' ? 'Continuar a Practicar' : 'Continue to Practice') : t('learn.continueToApply', language)} →
                </button>
              </div>
            )}
          </div>
          </VideoSeekProvider>
        )}

        {/* STEP 4: TUTOR — practice (default) or the evaluation, each by voice or with its text fallback */}
        {currentStep === 'tutor' && (
          <div className="py-8 sm:py-16">
            <TutorStep language={language} mode={tutorMode} onModeChange={openTutor}>
              {tutorMode === 'practice' ? (
                practiceMode === 'voice' ? (
                  <VoicePracticeFlow
                    language={language}
                    resourceId={resourceId}
                    concepts={concepts}
                    onComplete={() => openTutor('evaluate')}
                    onSwitchToText={() => setPracticeMode('text')}
                    onReviewMaterial={() => changeStep('learn')}
                    lastPracticeResult={lastPracticeResult}
                    lastPracticeDate={lastPracticeDate}
                  />
                ) : (
                  <>
                    <div className="mb-6">
                      <button
                        type="button"
                        onClick={() => setPracticeMode('voice')}
                        className="font-mono text-[10px] text-j-text-tertiary hover:text-j-warm transition-colors underline underline-offset-2"
                      >
                        ← {language === 'es' ? 'Volver a la práctica por voz' : 'Back to voice practice'}
                      </button>
                    </div>
                    <PracticeEvalStep
                      language={language}
                      resourceId={resourceId}
                      conceptIds={sections.map((s) => s.conceptId)}
                      initialState={practiceEvalState}
                      onStateChange={(next) => {
                        setPracticeEvalState(next);
                        saveLearnProgress(resourceId, buildProgress({ practiceEval: next }));
                      }}
                      onComplete={() => openTutor('evaluate')}
                    />
                  </>
                )
              ) : evalMode === 'voice' ? (
                <VoiceEvaluationFlow
                  resource={{ id: resourceId, title: resourceTitle, type: resourceType }}
                  concepts={concepts}
                  userId={userId}
                  language={language}
                  onCancel={() => openTutor('practice')}
                  onSwitchToText={() => setEvalMode('text')}
                />
              ) : (
                <EvaluationFlow
                  resource={{ id: resourceId, title: resourceTitle, type: resourceType }}
                  concepts={concepts}
                  userId={userId}
                  language={language}
                  onCancel={() => openTutor('practice')}
                />
              )}
            </TutorStep>
            {hasPractice && (
              <div className="mt-10 border-t border-j-border pt-8 text-center sm:mt-16 sm:pt-12">
                <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.2em] text-j-text-tertiary">
                  {language === 'es' ? 'Último paso' : 'Last step'}
                </p>
                <p className="mx-auto mb-6 max-w-md text-sm text-j-text-secondary">
                  {isPresentation
                    ? language === 'es'
                      ? 'Un simulacro de la presentación, en inglés: la presentas completa, después te hacen preguntas sobre el tema, y al final un reporte con lo que debes practicar.'
                      : 'A rehearsal of the talk, in English: you give it whole, then you get questions on the topic, and a report of what to practice.'
                    : language === 'es'
                      ? 'Un simulacro de la llamada, en inglés: preguntas que no preparaste, repreguntas sobre lo que digas y un reporte con lo que tenés que practicar.'
                      : 'A mock of the call, in English: questions you did not prepare, follow-ups on what you say, and a report of what to practice.'}
                </p>
                <button
                  onClick={() => changeStep('interview')}
                  className="min-h-[44px] bg-j-accent px-6 py-2.5 font-mono text-[10px] uppercase tracking-[0.15em] text-j-text-on-accent transition-colors hover:bg-j-accent-hover"
                >
                  {isPresentation
                    ? language === 'es' ? 'Simulacro de la presentación' : 'Rehearse the talk'
                    : language === 'es' ? 'Simulacro de entrevista' : 'Mock interview'} →
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>

    </WhisperProvider>
  );
}
