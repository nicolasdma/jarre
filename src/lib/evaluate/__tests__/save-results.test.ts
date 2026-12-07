/**
 * The decisions save-results takes before the one save: which concept a name
 * refers to, and which level changes and touches the answers produce.
 */

import { describe, expect, it } from 'vitest';
import { decideMastery, isEvaluationType, resolveConceptId } from '../save-results';

const CONCEPTS = [
  { id: 'reliability', name: 'Reliability' },
  { id: 'scalability', name: 'Scalability' },
];

describe('resolveConceptId', () => {
  it('matches exactly first, then by containment, ignoring case and spaces', () => {
    expect(resolveConceptId(CONCEPTS, '  RELIABILITY ')).toBe('reliability');
    expect(resolveConceptId(CONCEPTS, 'Scalab')).toBe('scalability');
    expect(resolveConceptId(CONCEPTS, 'Scalability in practice')).toBe('scalability');
    expect(resolveConceptId(CONCEPTS, 'Consensus')).toBeNull();
    expect(resolveConceptId(CONCEPTS, undefined)).toBeNull();
  });
});

describe('decideMastery', () => {
  it('advances by the rule, chains answers on one concept, and touches weak level-0 answers', () => {
    const decided = decideMastery(
      [
        { conceptId: 'reliability', type: 'explanation', score: 90 },
        { conceptId: 'scalability', type: 'scenario', score: 20 },
      ],
      { reliability: '0', scalability: '0' },
    );
    expect(decided.mastery).toEqual([{ concept_id: 'reliability', from: '0', to: '1', score: 90 }]);
    expect(decided.touch).toEqual(['scalability']);
  });

  it('starts a concept the levels do not list at 0', () => {
    expect(decideMastery([{ conceptId: 'new', type: 'explanation', score: 95 }], {}).mastery).toEqual([
      { concept_id: 'new', from: '0', to: '1', score: 95 },
    ]);
  });
});

describe('isEvaluationType', () => {
  it('knows the stored types and nothing else', () => {
    expect(isEvaluationType('tradeoff')).toBe(true);
    expect(isEvaluationType('toString')).toBe(false);
    expect(isEvaluationType('made-up')).toBe(false);
  });
});
