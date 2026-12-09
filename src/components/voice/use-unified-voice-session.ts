'use client';

/**
 * Jarre - Unified Voice Session Hook
 *
 * Single hook that replaces all 6 mode-specific voice hooks.
 * Wraps useVoiceSession with:
 * - Mode-specific prompt building via buildUnifiedSystemInstruction
 * - Tool call handling (scroll, show_definition, end_session, mark_discussed)
 * - Post-session scoring/summarizing per mode
 * - Unified state machine
 */

import { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { useVoiceSession, type EndGateAnswer, type MicStatus, type TutorState } from './use-voice-session';
import type { TimelineKind } from '@/lib/voice/session-timeline';
import type { FunctionResponse } from '@google/genai';
import {
  buildUnifiedSystemInstruction,
  type VoiceMode,
  type ModeParams,
  type SessionContext,
  type ContextStaleness,
  type ConceptForSession,
} from '@/lib/llm/voice-unified-prompt';
import { formatMemoryForPrompt, type LearnerConceptMemory } from '@/lib/learner-memory';
import { buildInterviewSession, type TutorLesson, type TutorSession } from '@/lib/llm/voice-tutor-session';
import type { InterviewSetup } from '@/lib/interview/personas';
import { TUTOR_TOOLS } from '@/lib/voice/tool-declarations';
import type { LiveVoice, TurnTaking } from '@/lib/voice/live-models';
import type { MicHealth } from '@/lib/voice/mic-activity';
import { handleToolCall, type ToolDispatch } from '@/lib/voice/tool-handler';
import { createLogger } from '@/lib/logger';
import type { Language } from '@/lib/translations';
import type { FunctionCall } from '@google/genai';
import { fetchWithKeys } from '@/lib/api/fetch-with-keys';

const log = createLogger('UnifiedVoice');

// ============================================================================
// Types
// ============================================================================

export type UnifiedSessionState =
  | 'idle'
  | 'loading'       // fetching context
  | 'connecting'
  | 'active'        // conversation in progress
  | 'scoring'       // post-session scoring (eval/practice/teach)
  | 'summarizing'   // post-session summary (exploration)
  | 'done'
  | 'error';

// ---- Result types per mode ----

interface ConceptConsolidation {
  conceptName: string;
  idealAnswer: string;
  divergence: string;
  connections: string;
  reviewSuggestion: string;
}

export interface EvalResult {
  responses: Array<{
    questionIndex: number;
    isCorrect: boolean;
    score: number;
    feedback: string;
    misconceptions?: string[];
    strengths?: string[];
  }>;
  overallScore: number;
  summary: string;
  evaluationId: string | null;
  saved: boolean;
  consolidation: ConceptConsolidation[];
}

export interface PracticeResult {
  responses: Array<{
    questionIndex: number;
    isCorrect: boolean;
    score: number;
    feedback: string;
    neededHelp: boolean;
    understood: boolean;
    misconceptions?: string[];
    strengths?: string[];
  }>;
  overallScore: number;
  summary: string;
  passedGate: boolean;
  consolidation: ConceptConsolidation[];
}

export interface TeachResult {
  responses: Array<{
    questionIndex: number;
    isCorrect: boolean;
    score: number;
    feedback: string;
  }>;
  overallScore: number;
  summary: string;
  masteryAdvanced: boolean;
  previousLevel: number;
  newLevel: number;
}

export interface ExplorationResult {
  summary: string | null;
  discoveredConnections: number;
  openQuestions: string[];
}

export type UnifiedSessionResult =
  | { mode: 'eval'; evaluationResult: EvalResult }
  | { mode: 'practice'; practiceResult: PracticeResult }
  | { mode: 'teach'; teachResult: TeachResult }
  | { mode: 'exploration'; explorationResult: ExplorationResult }
  | { mode: 'debate' }
  | { mode: 'freeform' }
  | { mode: 'interview' };

// ---- Params ----

interface DebateTopic {
  topic: string;
  position: string;
  conceptIds: string[];
}

export interface UseUnifiedVoiceSessionParams {
  mode: VoiceMode;
  language: Language;

  // Eval/Practice/Learning
  resourceId?: string;
  concepts?: ConceptForSession[];
  masteryLevel?: number;
  resourceTitle?: string;

  // Exploration
  userResourceId?: string;

  // Debate
  debateTopic?: DebateTopic;

  // Teach
  conceptForTeach?: ConceptForSession;

  // Learning (sidebar tutor) — sectionId for DB type 'teaching'
  sectionId?: string;
  sectionContent?: string;
  sectionTitle?: string;
  /** Learning: every section of the resource, so the tutor knows the whole lesson. */
  lessonSections?: { title: string; content: string }[];

  // Interview mock: the lesson it rehearses and who interviews, how deep;
  // or a session already built (the coding mock, src/lib/coding/mock-session.ts).
  interview?: { lesson: TutorLesson; setup: InterviewSetup } | { session: TutorSession };
  /** After a dropped connection is restored. */
  onReconnected?: () => void;
  /** Whoever owns the session's clock may refuse the tutor's closing words (use-voice-session.ts, `endGate`). */
  endGate?: (context: { elapsedS: number; lastLearnerText: string | null }) => EndGateAnswer;
  /** The tutor's turn ended on the server (its audio may still be playing): the quiet moment for a context note. */
  onModelTurnComplete?: () => void;
  /** Short facts about the setup (persona, style, depth), stored with the session's diagnostics. Never conversation text. */
  diagFacts?: Record<string, string | number | boolean>;
  /** How long a pause ends the learner's turn; default by mode (`patient` for the interview). */
  turnTaking?: TurnTaking;
  /** The voice of this session's tutor or interviewer; default Kore. */
  voiceName?: LiveVoice;
  /** How fast that voice plays, same pitch (src/lib/voice/speech-pace.ts); default 1. */
  playbackTempo?: number;

  // Tool handling
  onToolAction?: ToolDispatch;

  // Completion callbacks
  onSessionComplete?: () => void;
  onExplorationComplete?: (result: ExplorationResult) => void;
}

interface TranscriptEntry {
  role: 'user' | 'model';
  text: string;
  /** When the utterance's first and latest transcription fragment arrived (ISO, ms). */
  startedAt?: string;
  endedAt?: string;
}

export interface UnifiedVoiceSession {
  state: UnifiedSessionState;
  tutorState: TutorState;
  error: string | null;
  elapsed: number;
  /**
   * The saved session of this call. Set once the call is stored and kept after it
   * ends (the interview closing reads it to build and save the report), cleared
   * when a new call starts. The base session drops its id on disconnect, so this
   * is not the base session's id.
   */
  sessionId: string | null;
  result: UnifiedSessionResult | null;
  /** Live transcript entries */
  transcript: TranscriptEntry[];
  /** Mic MediaStream for audio level analysis */
  stream: MediaStream | null;
  /** Whether the mic delivers signal and the model transcribes it. */
  micHealth: MicHealth;
  /** Last time the mic carried the learner's voice (Date.now clock), or null. */
  micLastVoiceAt: () => number | null;
  /** The capture and the socket right now, for a status line (read on a timer). */
  micStatus: () => MicStatus;
  /** The learner pressed a key in the editor (for `adaptive` turn taking). */
  noteTyping: () => void;
  /** The tutor's playback AnalyserNode right now (a getter: it changes during the call). */
  getPlaybackAnalyser: () => AnalyserNode | null;
  /** Text into the live conversation (context, or `respond` to make the model speak now). */
  sendText: (text: string, options?: { respond?: boolean; kind?: string }) => void;
  /** One event on the session's timeline (voice_sessions.client_diag): codes and numbers only. */
  markDiag: (kind: TimelineKind, data?: Record<string, number | string | boolean>) => void;

  start: () => Promise<void>;
  stop: () => void;
  retryPostProcess: () => void;
}

// ============================================================================
// Session type mapping
// ============================================================================

function sessionTypeForMode(mode: VoiceMode): 'teaching' | 'evaluation' | 'practice' | 'exploration' | 'freeform' | 'debate' {
  switch (mode) {
    case 'eval': return 'evaluation';
    case 'teach': return 'evaluation'; // Reuses evaluation type in DB
    case 'practice': return 'practice';
    case 'exploration': return 'exploration';
    case 'debate': return 'debate';
    case 'freeform': return 'freeform';
    case 'learning': return 'teaching';
    case 'interview': return 'practice'; // Needs only resourceId; no scoring runs for it
  }
}

function sectionIdForMode(mode: VoiceMode, params: UseUnifiedVoiceSessionParams): string {
  switch (mode) {
    case 'exploration': return params.userResourceId || '';
    case 'debate': return `debate-${params.debateTopic?.topic || ''}`;
    case 'freeform': return 'freeform';
    case 'learning': return params.sectionId || '';
    default: return '';
  }
}

function summarizeConceptNames(concepts?: ConceptForSession[]): string | null {
  if (!concepts?.length) return null;
  const names = concepts
    .map((concept) => concept.name?.trim())
    .filter((name): name is string => Boolean(name));

  if (!names.length) return null;

  const visibleNames = names.slice(0, 3);
  const extraCount = names.length - visibleNames.length;
  const suffix = extraCount > 0 ? ` +${extraCount} more` : '';
  return `${visibleNames.join(', ')}${suffix}`;
}

function sectionTitleForMode(mode: VoiceMode, params: UseUnifiedVoiceSessionParams): string {
  const explicitSectionTitle = params.sectionTitle?.trim();
  if (explicitSectionTitle) return explicitSectionTitle;

  const explicitResourceTitle = params.resourceTitle?.trim();
  const conceptSummary = summarizeConceptNames(params.concepts);
  const teachConceptName = params.conceptForTeach?.name?.trim();
  const debateTopic = params.debateTopic?.topic?.trim();

  switch (mode) {
    case 'eval':
      return explicitResourceTitle || conceptSummary || 'Voice evaluation';
    case 'practice':
      return explicitResourceTitle || conceptSummary || 'Voice practice';
    case 'teach':
      return teachConceptName || 'Teach session';
    case 'exploration':
      return explicitResourceTitle || 'Resource exploration';
    case 'debate':
      return debateTopic || 'Debate session';
    case 'freeform':
      return 'Freeform session';
    case 'learning':
      return explicitResourceTitle || 'Learning session';
    case 'interview':
      return explicitResourceTitle || 'Interview mock';
  }
}

// ============================================================================
// Hook
// ============================================================================

export function useUnifiedVoiceSession(params: UseUnifiedVoiceSessionParams): UnifiedVoiceSession {
  const {
    mode,
    language,
    resourceId,
    concepts,
    masteryLevel,
    resourceTitle,
    sectionContent,
    sectionTitle,
    lessonSections,
    interview,
    userResourceId,
    debateTopic,
    conceptForTeach,
    onToolAction,
    onSessionComplete,
    onExplorationComplete,
    onReconnected,
    endGate,
    diagFacts,
    onModelTurnComplete,
    turnTaking,
    voiceName,
    playbackTempo,
  } = params;

  const [state, setState] = useState<UnifiedSessionState>('idle');
  const [callSessionId, setCallSessionId] = useState<string | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [result, setResult] = useState<UnifiedSessionResult | null>(null);
  const [systemInstruction, setSystemInstruction] = useState<string | null>(null);
  const [promptVersion, setPromptVersion] = useState<string | undefined>(undefined);
  /** Facts the prompt builder reports about what it built (the curveballs it drew). */
  const [promptFacts, setPromptFacts] = useState<Record<string, string | number | boolean> | undefined>(undefined);
  const [initialMessage, setInitialMessage] = useState<string | undefined>(undefined);
  const [fetchedConceptIds, setFetchedConceptIds] = useState<string[]>([]);

  const sessionIdRef = useRef<string | null>(null);
  const postProcessStartedRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const onToolActionRef = useRef(onToolAction);
  onToolActionRef.current = onToolAction;
  const onSessionCompleteRef = useRef(onSessionComplete);
  onSessionCompleteRef.current = onSessionComplete;
  const onExplorationCompleteRef = useRef(onExplorationComplete);
  onExplorationCompleteRef.current = onExplorationComplete;

  // ---- Tool call handling ----

  // Refs to break circular dependencies: handleGeminiToolCall needs handleSessionComplete
  // and sendToolResponse, but both are defined later.
  const sendToolResponseRef = useRef<(r: FunctionResponse[]) => void>(() => {});
  const handleSessionCompleteRef = useRef<() => void>(() => {});
  const stopVoiceSessionRef = useRef<() => void>(() => {});

  const handleGeminiToolCall = useCallback((functionCalls: FunctionCall[]) => {
    log.info(
      `[ToolCall] Received ${functionCalls.length} call(s): ${functionCalls
        .map((call) => call.name || 'unknown')
        .join(', ')}`,
    );
    let shouldCompleteSession = false;

    for (const call of functionCalls) {
      const result = handleToolCall(call, (action) => {
        onToolActionRef.current?.(action);
        if (action.type === 'END_SESSION') {
          log.info(`[ToolCall] END_SESSION requested (reason=${action.reason})`);
          shouldCompleteSession = true;
        }
      });
      sendToolResponseRef.current([{
        id: call.id,
        name: call.name!,
        response: { output: result },
      } as FunctionResponse]);
    }

    if (shouldCompleteSession) {
      log.info('[ToolCall] Triggering handleSessionComplete from END_SESSION');
      handleSessionCompleteRef.current();
    }
  }, []);

  // ---- Post-session scoring ----

  const scoreEvalSession = useCallback(async (voiceSessionId: string) => {
    setState('scoring');
    log.info(`[PostProcess] Scoring eval session ${voiceSessionId}`);
    try {
      const res = await fetchWithKeys('/api/evaluate/voice-score', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ voiceSessionId }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to score evaluation');
      }
      const data = await res.json();
      log.info(
        `[PostProcess] Eval scoring complete for ${voiceSessionId}: score=${data.overallScore}, saved=${data.saved}`,
      );
      setResult({
        mode: 'eval',
        evaluationResult: {
          responses: data.responses,
          overallScore: data.overallScore,
          summary: data.summary,
          evaluationId: data.evaluationId,
          saved: data.saved,
          consolidation: data.consolidation || [],
        },
      });
      setState('done');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Scoring failed';
      log.error(`[PostProcess] Eval scoring failed for ${voiceSessionId}:`, msg);
      setSessionError(msg);
      setState('error');
    }
  }, []);

  const scorePracticeSession = useCallback(async (voiceSessionId: string) => {
    setState('scoring');
    log.info(`[PostProcess] Scoring practice session ${voiceSessionId}`);
    try {
      const res = await fetchWithKeys('/api/evaluate/voice-practice-score', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ voiceSessionId }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to score practice');
      }
      const data = await res.json();
      log.info(
        `[PostProcess] Practice scoring complete for ${voiceSessionId}: score=${data.overallScore}, passedGate=${data.passedGate}`,
      );
      setResult({
        mode: 'practice',
        practiceResult: {
          responses: data.responses,
          overallScore: data.overallScore,
          summary: data.summary,
          passedGate: data.passedGate,
          consolidation: data.consolidation || [],
        },
      });
      setState('done');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Scoring failed';
      log.error(`[PostProcess] Practice scoring failed for ${voiceSessionId}:`, msg);
      setSessionError(msg);
      setState('error');
    }
  }, []);

  const teachConceptId = conceptForTeach?.id;
  const scoreTeachSession = useCallback(async (voiceSessionId: string) => {
    setState('scoring');
    log.info(`[PostProcess] Scoring teach session ${voiceSessionId}`);
    try {
      const res = await fetchWithKeys('/api/evaluate/voice-teach-score', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ voiceSessionId, conceptId: teachConceptId }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to score teaching');
      }
      const data = await res.json();
      log.info(
        `[PostProcess] Teach scoring complete for ${voiceSessionId}: score=${data.overallScore}, masteryAdvanced=${data.masteryAdvanced}`,
      );
      setResult({
        mode: 'teach',
        teachResult: {
          responses: data.responses,
          overallScore: data.overallScore,
          summary: data.summary,
          masteryAdvanced: data.masteryAdvanced,
          previousLevel: data.previousLevel,
          newLevel: data.newLevel,
        },
      });
      setState('done');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Scoring failed';
      log.error(`[PostProcess] Teach scoring failed for ${voiceSessionId}:`, msg);
      setSessionError(msg);
      setState('error');
    }
  }, [teachConceptId]);

  const generateExplorationSummary = useCallback(async (sessionId: string) => {
    setState('summarizing');
    log.info(`[PostProcess] Generating exploration summary for session ${sessionId}`);
    try {
      const res = await fetchWithKeys('/api/resources/exploration-summary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, userResourceId }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to generate summary');
      }
      const data = await res.json();
      log.info(
        `[PostProcess] Exploration summary complete for ${sessionId}: discoveredConnections=${data.discoveredConnections?.length || 0}`,
      );
      const explorationResult: ExplorationResult = {
        summary: data.summary,
        discoveredConnections: data.discoveredConnections?.length || 0,
        openQuestions: data.openQuestions || [],
      };
      setResult({ mode: 'exploration', explorationResult });
      setState('done');
      onExplorationCompleteRef.current?.(explorationResult);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Summary failed';
      log.error(`[PostProcess] Exploration summary failed for ${sessionId}:`, msg);
      setSessionError(msg);
      setState('error');
    }
  }, [userResourceId]);

  // ---- Post-session dispatch ----

  const runPostProcess = useCallback(async (sessionId: string) => {
    log.info(`[PostProcess] Starting for mode=${mode}, sessionId=${sessionId}`);
    switch (mode) {
      case 'eval':
        await scoreEvalSession(sessionId);
        break;
      case 'practice':
        await scorePracticeSession(sessionId);
        break;
      case 'teach':
        await scoreTeachSession(sessionId);
        break;
      case 'exploration':
        await generateExplorationSummary(sessionId);
        break;
      case 'debate':
        setResult({ mode: 'debate' });
        setState('done');
        break;
      case 'freeform':
        setResult({ mode: 'freeform' });
        setState('done');
        break;
      case 'learning':
        setResult({ mode: 'freeform' });
        setState('done');
        break;
      case 'interview':
        setResult({ mode: 'interview' });
        setState('done');
        break;
    }
    log.info(`[PostProcess] Completed dispatch for mode=${mode}, sessionId=${sessionId}`);
  }, [mode, scoreEvalSession, scorePracticeSession, scoreTeachSession, generateExplorationSummary]);

  // ---- Handle session completion (from keyword or tool call) ----

  const handleSessionComplete = useCallback(() => {
    if (postProcessStartedRef.current) return;
    postProcessStartedRef.current = true;

    const sid = sessionIdRef.current;
    log.info(`[SessionComplete] Triggered for mode=${mode}, sessionId=${sid ?? 'none'}`);

    // Ensure live audio stream/socket is closed before post-processing.
    stopVoiceSessionRef.current();

    if (sid) {
      runPostProcess(sid);
    } else {
      log.warn('[SessionComplete] No sessionId available, skipping post-process');
    }
    onSessionCompleteRef.current?.();
  }, [mode, runPostProcess]);

  // Keep ref in sync for tool call handler
  handleSessionCompleteRef.current = handleSessionComplete;

  // ---- Base voice session ----

  const effectiveSectionTitle = sectionTitleForMode(mode, params);

  const sessionFacts = useMemo(() => ({ ...promptFacts, ...diagFacts }), [promptFacts, diagFacts]);

  const voiceSession = useVoiceSession({
    sectionId: sectionIdForMode(mode, params),
    sectionContent: sectionContent || '',
    sectionTitle: effectiveSectionTitle,
    language,
    onSessionComplete: handleSessionComplete,
    // For learning mode, don't override — let useVoiceSession build the prompt
    // (buildLearningSession) from the whole lesson, same as VoicePanel inline.
    systemInstructionOverride: mode === 'learning' ? undefined : (systemInstruction || 'pending'),
    promptVersion,
    diagFacts: sessionFacts,
    sessionType: sessionTypeForMode(mode),
    resourceId,
    initialMessage,
    conceptIds: fetchedConceptIds,
    // Learning and interview end by a spoken phrase and never use the UI
    // tools; declaring them only invites a call before the first word.
    tools: mode === 'learning' || mode === 'interview' ? undefined : TUTOR_TOOLS,
    onToolCall: handleGeminiToolCall,
    lessonTitle: resourceTitle,
    lessonSections,
    turnTaking: turnTaking ?? (mode === 'interview' ? 'patient' : 'default'),
    voiceName,
    playbackTempo,
    endPolicy: mode === 'interview' ? 'interview' : mode === 'learning' ? 'learning' : 'default',
    endGate,
    onReconnected,
    onModelTurnComplete,
  });

  // Keep sendToolResponse ref in sync
  sendToolResponseRef.current = voiceSession.sendToolResponse;
  stopVoiceSessionRef.current = voiceSession.disconnect;

  // Track session ID: the ref for the post-process callbacks, the state for the
  // screen. Both outlive the base session's id, which is cleared on disconnect.
  if (voiceSession.sessionId && voiceSession.sessionId !== sessionIdRef.current) {
    sessionIdRef.current = voiceSession.sessionId;
  }
  // Adjusted while rendering (React's pattern for state derived from a changing value).
  if (voiceSession.sessionId && voiceSession.sessionId !== callSessionId) {
    setCallSessionId(voiceSession.sessionId);
  }

  // ---- Derive state from base session ----

  useEffect(() => {
    if (state === 'scoring' || state === 'summarizing' || state === 'done') return;
    // While loading, only the connection this start opened moves the state on: a stale
    // 'error' or 'disconnected' from an earlier session must not. Before, 'loading' returned
    // here unconditionally, so a session that connected stayed 'loading' for good (the
    // coding mock's clock never started and its notes never reached the interviewer).
    if (state === 'loading' && voiceSession.connectionState !== 'connected') return;
    if (voiceSession.connectionState === 'connected' || voiceSession.connectionState === 'reconnecting') {
      setState('active');
    } else if (voiceSession.connectionState === 'connecting') {
      setState('connecting');
    } else if (voiceSession.connectionState === 'error') {
      setState('error');
      setSessionError(voiceSession.error);
    }
  }, [voiceSession.connectionState, voiceSession.error, state]);

  // ---- Context fetching + prompt building per mode ----

  const fetchContextAndBuildPrompt = useCallback(async (): Promise<{
    instruction: string;
    initialMsg: string | undefined;
    conceptIds: string[];
    /** Which prompt it is, when the builder versions it. */
    promptVersion?: string;
    facts?: Record<string, string | number | boolean>;
  }> => {
    let learnerMemory: LearnerConceptMemory[] = [];
    let summary: string | undefined;
    let staleness: ContextStaleness = 'stale';
    let modeParams: ModeParams;
    let initialMsg: string;
    let cIds: string[] = [];

    switch (mode) {
      case 'eval': {
        if (!concepts?.length) throw new Error('Concepts required for eval mode');
        modeParams = { mode: 'eval', concepts, masteryLevel };
        initialMsg = language === 'es' ? 'Estoy listo para la evaluación.' : "I'm ready for the evaluation.";
        cIds = concepts.map((c) => c.id);
        break;
      }
      case 'practice': {
        if (!concepts?.length) throw new Error('Concepts required for practice mode');
        modeParams = { mode: 'practice', concepts };
        initialMsg = language === 'es' ? 'Estoy listo para practicar.' : "I'm ready to practice.";
        cIds = concepts.map((c) => c.id);
        break;
      }
      case 'teach': {
        if (!conceptForTeach) throw new Error('Concept required for teach mode');
        modeParams = { mode: 'teach', concept: conceptForTeach };
        initialMsg = language === 'es'
          ? `Te voy a explicar ${conceptForTeach.name}.`
          : `I'm going to explain ${conceptForTeach.name} to you.`;
        cIds = [conceptForTeach.id];
        break;
      }
      case 'exploration': {
        if (!userResourceId) throw new Error('userResourceId required for exploration mode');
        const contextUrl = new URL('/api/voice/session/context', window.location.origin);
        contextUrl.searchParams.set('userResourceId', userResourceId);
        const res = await fetch(contextUrl.toString());
        if (!res.ok) throw new Error('Failed to fetch resource context');
        const context = await res.json();
        if (!context.resource) throw new Error('Resource not found');

        const links = (context.links || []).map((l: Record<string, unknown>) => ({
          extractedName: (l.extracted_concept_name || l.extractedConceptName) as string,
          relationship: l.relationship as string,
          curriculumConceptName: l.conceptName as string,
          curriculumDefinition: (l.conceptDefinition || '') as string,
          explanation: (l.explanation || '') as string,
        }));
        const conceptProgress = (context.links || []).map((l: Record<string, unknown>) => ({
          conceptName: l.conceptName as string,
          level: (l.masteryLevel || 0) as number,
        }));
        cIds = (context.links || []).map((l: Record<string, unknown>) => l.concept_id as string).filter(Boolean);
        learnerMemory = context.learnerMemory || [];

        modeParams = {
          mode: 'exploration',
          resource: {
            title: context.resource.title,
            type: context.resource.type,
            summary: context.resource.summary || '',
            userNotes: context.resource.user_notes,
          },
          links,
          conceptProgress,
        };
        initialMsg = language === 'es'
          ? `Vi "${context.resource.title}" y quiero discutirlo.`
          : `I watched/read "${context.resource.title}" and I want to discuss it.`;
        break;
      }
      case 'debate': {
        if (!debateTopic) throw new Error('debateTopic required for debate mode');
        const contextUrl = new URL('/api/voice/session/context', window.location.origin);
        contextUrl.searchParams.set('sectionId', 'debate');
        if (debateTopic.conceptIds.length > 0) {
          contextUrl.searchParams.set('conceptIds', debateTopic.conceptIds.join(','));
        }
        const contextRes = await fetch(contextUrl.toString());
        const context = contextRes.ok ? await contextRes.json() : {};
        learnerMemory = context.learnerMemory || [];

        const defsRes = await fetch(`/api/concepts/definitions?ids=${debateTopic.conceptIds.join(',')}`).catch(() => null);
        const defsData = defsRes?.ok ? await defsRes.json() : { definitions: {} };
        cIds = debateTopic.conceptIds;

        modeParams = {
          mode: 'debate',
          topic: debateTopic.topic,
          position: debateTopic.position,
          conceptDefinitions: defsData.definitions || {},
        };
        initialMsg = language === 'es'
          ? `No estoy de acuerdo con que "${debateTopic.position}". Debatamos.`
          : `I disagree that "${debateTopic.position}". Let's debate.`;
        break;
      }
      case 'freeform': {
        const progressRes = await fetch('/api/voice/freeform/context').then((r) => r.ok ? r.json() : null);
        if (!progressRes) throw new Error('Failed to fetch freeform context');
        learnerMemory = progressRes.learnerMemory || [];

        modeParams = {
          mode: 'freeform',
          conceptProgress: progressRes.conceptProgress || [],
          recentActivity: progressRes.recentActivity || [],
          aggregatedOpenQuestions: progressRes.openQuestions || [],
        };
        initialMsg = language === 'es'
          ? 'Estuve pensando en algunas cosas y quiero charlar.'
          : "I've been thinking about some things and want to chat.";
        break;
      }
      case 'learning': {
        // No custom prompt — useVoiceSession builds it (buildLearningSession)
        // with its own opener, from the whole lesson.
        cIds = concepts?.map((c) => c.id) || [];
        return { instruction: '', initialMsg: undefined, conceptIds: cIds };
      }
      case 'interview': {
        if (!interview) throw new Error('interview setup required for interview mode');
        const session = 'session' in interview ? interview.session : buildInterviewSession(interview);
        return { instruction: session.instruction, initialMsg: session.opener, conceptIds: [], promptVersion: session.promptVersion, facts: session.facts };
      }
    }

    // Fetch learner memory for modes that don't fetch it themselves
    if (learnerMemory.length === 0 && cIds.length > 0 && mode !== 'exploration' && mode !== 'debate' && mode !== 'freeform') {
      const contextUrl = new URL('/api/voice/session/context', window.location.origin);
      contextUrl.searchParams.set('sectionId', '');
      contextUrl.searchParams.set('conceptIds', cIds.join(','));
      const ctxRes = await fetch(contextUrl.toString()).catch(() => null);
      if (ctxRes?.ok) {
        const ctx = await ctxRes.json();
        learnerMemory = ctx.learnerMemory || [];
        summary = ctx.summary;
      }
    }

    const sessionContext: SessionContext = {
      summary,
      learnerMemory,
      staleness,
    };

    let instruction = buildUnifiedSystemInstruction({
      mode,
      language,
      modeParams,
      context: sessionContext,
    });

    // Also inject formatted learner memory (for the base hook's legacy handling)
    const memoryText = formatMemoryForPrompt(learnerMemory, language);
    if (memoryText) {
      instruction += `\n\n${memoryText}`;
    }

    return { instruction, initialMsg, conceptIds: cIds };
  }, [mode, language, concepts, masteryLevel, resourceTitle, sectionContent, sectionTitle, userResourceId, debateTopic, conceptForTeach, interview]);

  // ---- Start ----

  const start = useCallback(async () => {
    // Abort any in-flight start
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    log.info(`[Start] mode=${mode}, resourceId=${resourceId ?? 'none'}, concepts=${concepts?.length ?? 0}`);
    setState('loading');
    setSessionError(null);
    setResult(null);
    sessionIdRef.current = null;
    setCallSessionId(null);
    postProcessStartedRef.current = false;

    try {
      const { instruction, initialMsg, conceptIds: cIds, promptVersion: version, facts } = await fetchContextAndBuildPrompt();
      if (controller.signal.aborted) return;

      setSystemInstruction(instruction);
      setPromptVersion(version);
      setPromptFacts(facts);
      setInitialMessage(initialMsg);
      setFetchedConceptIds(cIds);

      // Small delay to let state propagate through useVoiceSession
      await new Promise((resolve) => setTimeout(resolve, 100));
      if (controller.signal.aborted) return;

      await voiceSession.connect();
    } catch (err) {
      if (controller.signal.aborted) return;
      const msg = err instanceof Error ? err.message : 'Failed to start session';
      log.error(`${mode} start failed:`, msg);
      setSessionError(msg);
      setState('error');
    }
  }, [mode, fetchContextAndBuildPrompt, voiceSession]);

  // ---- Stop ----

  const stop = useCallback(() => {
    // Cancel any in-flight start() (context fetch, etc.)
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;

    const sid = sessionIdRef.current;
    voiceSession.disconnect();

    if (sid) {
      runPostProcess(sid);
    } else {
      setState('done');
    }
  }, [voiceSession, runPostProcess]);

  // ---- Retry post-processing ----

  const retryPostProcess = useCallback(() => {
    const sid = sessionIdRef.current;
    if (sid) {
      runPostProcess(sid);
    } else {
      // Error happened before session was created (e.g. context fetch failed) — restart
      start();
    }
  }, [runPostProcess, start]);

  return {
    state,
    tutorState: voiceSession.tutorState,
    error: sessionError || voiceSession.error,
    elapsed: voiceSession.elapsed,
    sessionId: callSessionId,
    result,
    transcript: voiceSession.transcript,
    stream: voiceSession.stream,
    micHealth: voiceSession.micHealth,
    micLastVoiceAt: voiceSession.micLastVoiceAt,
    micStatus: voiceSession.micStatus,
    noteTyping: voiceSession.noteTyping,
    getPlaybackAnalyser: voiceSession.getPlaybackAnalyser,
    sendText: voiceSession.sendText,
    markDiag: voiceSession.markDiag,
    start,
    stop,
    retryPostProcess,
  };
}
