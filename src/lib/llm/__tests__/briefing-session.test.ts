import { describe, expect, it } from 'vitest';
import { buildInterviewSession } from '../voice-tutor-session';
import { availableInterviewStyles, resolveInterviewSetup } from '../../interview/personas';

const lesson = {
  title: 'Acme call',
  sections: [{ title: 'RLS', content: 'RLS is evaluated on every query.' }],
  drills: [{ slug: '00-plan', title: 'Plan', text_en: 'MY PREPARED ANSWER ABOUT THE PLAN.' }],
};

const BRIEF = 'Acme V2 and the Partner Portal. The two systems have distinct databases and talk through server-to-server contracts.';
const config = {
  context: 'A technical call with Sam, technical cofounder of Acme.',
  briefing: BRIEF,
  personas: [
    {
      id: 'sam', name: 'Sam', label: 'Sam', blurb: 'Cofounder', role: 'technical cofounder of Acme', tone: 'friendly',
      focus: 'the brief', pushback: 'vague plans', technical: 'high',
    },
  ],
  learner: { facts: [{ id: 'f1', text: 'FACT ABOUT THE CANDIDATE' }], gaps: [] },
};

describe('briefing discussion (owner, 2026-12-09: "hablando sobre el doc, no yo explicando mis cosas")', () => {
  it('is offered only when the lesson has the company document', () => {
    expect(availableInterviewStyles(config)).toContain('briefing');
    expect(availableInterviewStyles({ ...config, briefing: undefined })).not.toContain('briefing');
  });

  it('falls back to the guided style without a document', () => {
    expect(resolveInterviewSetup({ ...config, briefing: undefined }, { style: 'briefing' }).style).toBe('guided');
  });

  it('discusses the document and never sees the prepared answers', () => {
    const setup = resolveInterviewSetup(config, { personaId: 'sam', style: 'briefing', depth: 3 });
    const { instruction, promptVersion, language } = buildInterviewSession({ lesson, setup });
    expect(language).toBe('en');
    expect(promptVersion).toContain('briefing-');
    expect(instruction).toContain(BRIEF);
    expect(instruction).toContain('A technical call with Sam');
    expect(instruction).toContain('interview complete');
    expect(instruction).toContain('Do not ask them to walk through their CV');
    // It opens with the candidate briefing the document back, and asks for one part explained again later.
    expect(instruction).toContain('ask them to brief you back');
    expect(instruction).toContain('explain one specific part back to you');
    // The document's own preparation areas are where it asks about the candidate's prior work.
    expect(instruction).toContain('"Useful preparation" section');
    expect(instruction).not.toContain('MY PREPARED ANSWER');
    expect(instruction).not.toContain('FACT ABOUT THE CANDIDATE');
  });

  it('presses harder at depth 3 than at depth 1', () => {
    const at = (depth: number) =>
      buildInterviewSession({ lesson, setup: resolveInterviewSetup(config, { personaId: 'sam', style: 'briefing', depth }) }).instruction;
    expect(at(3)).toContain('concrete scenario grounded in the document');
    expect(at(1)).not.toContain('concrete scenario grounded in the document');
  });
});
