import { describe, expect, it } from 'vitest';
import { callVocabulary, learnerForPrompt, learnerIds, LearnerSchema } from '../learner';
import { resolveInterviewSetup } from '../personas';
import { toKeyTerm } from '../../practice/key-terms';

const learner = {
  facts: [
    { id: 'side.tisko', text: 'Tisko: Inngest functions orchestrate durable workflows.', names: ['Tisko', 'Inngest'] },
    { id: 'stack.inngest', text: 'Inngest · where: Tisko · depth: light', names: ['Inngest', 'tisko'], scope: 'index' },
  ],
  gaps: [{ id: 'gap.temporal', name: 'Temporal', text: 'not yet' }],
};

describe('interview learner', () => {
  it('validates ids once across facts and gaps, and a fact is the lesson\'s unless it says otherwise', () => {
    expect(LearnerSchema.safeParse(learner).success).toBe(true);
    const repeated = { ...learner, gaps: [{ id: 'side.tisko', name: 'Temporal' }] };
    expect(LearnerSchema.safeParse(repeated).success).toBe(false);
    expect(LearnerSchema.parse(learner).facts.map((f) => f.scope)).toEqual(['lesson', 'index']);
  });

  it('derives one vocabulary from the glossary, the fact names and the gaps, without repeats', () => {
    const vocabulary = callVocabulary({
      keyTerms: [toKeyTerm({ term: 'Inngest', heard_as: ['in gest'], say: 'ÍN-guest' }), toKeyTerm('pgvector')],
      learner: LearnerSchema.parse(learner),
    });
    expect(vocabulary.map((v) => v.term)).toEqual(['Inngest', 'pgvector', 'Tisko', 'Temporal']);
    expect(vocabulary[0]).toEqual({ term: 'Inngest', heardAs: ['in gest'], say: 'ÍN-guest', from: 'glossary' });
    expect(vocabulary.find((v) => v.term === 'Temporal')?.from).toBe('gap');
  });

  it('renders facts and gaps with their ids, the same text for every reader, and the lesson scope without the index', () => {
    const parsed = LearnerSchema.parse(learner);
    expect(learnerForPrompt(parsed)).toBe(
      [
        'What is true about the candidate (facts, id in brackets):',
        '- [side.tisko] Tisko: Inngest functions orchestrate durable workflows.',
        '- [stack.inngest] Inngest · where: Tisko · depth: light',
        '',
        'What the candidate has NOT done or used (gaps, id in brackets):',
        '- [gap.temporal] Temporal: not yet',
      ].join('\n'),
    );
    expect(learnerForPrompt(parsed, { scope: 'lesson' })).not.toContain('stack.inngest');
    expect(learnerForPrompt(parsed, { scope: 'lesson' })).toContain('[gap.temporal]');
    expect(learnerForPrompt({ facts: [], gaps: [] })).toBe('');
    expect([...learnerIds(LearnerSchema.parse(learner))]).toEqual(['side.tisko', 'stack.inngest', 'gap.temporal']);
  });

  it('reaches the setup from the lesson, and is empty when the lesson has none', () => {
    expect(resolveInterviewSetup({ learner }).learner.facts).toHaveLength(2);
    expect(resolveInterviewSetup({}).learner).toEqual({ facts: [], gaps: [] });
  });
});
