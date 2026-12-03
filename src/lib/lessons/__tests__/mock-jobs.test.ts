import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LessonSchema } from '../lesson-format';
import { resolveInterviewSetup } from '../../interview/personas';
import { buildInterviewSession } from '../../llm/voice-tutor-session';

/** The fictional jobs for the real-call interview mock (content/mock-jobs, docs/lesson-format.md). */
const dir = join(__dirname, '../../../../content/mock-jobs');
const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
const lessons = files.map((f) => ({ file: f, lesson: LessonSchema.parse(JSON.parse(readFileSync(join(dir, f), 'utf8'))) }));

describe('mock job lessons', () => {
  it('are four, each valid against the lesson schema and named after its id', () => {
    expect(files).toHaveLength(4);
    for (const { file, lesson } of lessons) expect(file).toBe(`${lesson.id}.json`);
  });

  it('have no drills, cards or answer key, and open in the real-call style', () => {
    for (const { lesson } of lessons) {
      expect(lesson.id.startsWith('mockjob-')).toBe(true);
      expect([lesson.track, lesson.phase]).toEqual(['entrevistas', '5']);
      expect(lesson.drills).toEqual([]);
      expect(lesson.enroll_cards).toBe(false);
      expect(lesson.concepts.flatMap((c) => [...c.cards, ...c.quizzes, ...c.open])).toEqual([]);
      expect(lesson.interview?.questions).toEqual([]);
      expect(lesson.interview?.default_style).toBe('real-call');
      expect(resolveInterviewSetup(lesson.interview).style).toBe('real-call');
    }
  });

  it('carry a posting with the role, the stack, the contract, the pay, the process and the benefits, shown as the lesson text too', () => {
    for (const { lesson } of lessons) {
      const posting = lesson.interview?.posting ?? '';
      expect(posting.length).toBeGreaterThan(1500);
      expect(posting).toMatch(/USD/);
      expect(posting).toMatch(/process/i);
      expect(posting).toMatch(/requirements/i);
      expect(lesson.concepts).toHaveLength(1);
      expect(lesson.concepts[0].section.markdown).toBe(posting);
      expect(lesson.interview?.context).toMatch(/fictional/);
    }
  });

  it('give every job a recruiter, and two of them a technical lead', () => {
    for (const { lesson } of lessons) {
      const personas = lesson.interview?.personas ?? [];
      expect(personas[0].technical).not.toBe('high');
      expect(lesson.interview?.default_persona).toBe(personas[0].id);
      for (const p of personas) expect(p.voice).toBeDefined();
    }
    const withLead = lessons.filter(({ lesson }) => lesson.interview?.personas.some((p) => p.technical === 'high'));
    expect(withLead).toHaveLength(2);
  });

  it('spread over a game studio, a Go backend, a React front end and an AI product', () => {
    const postings = lessons.map(({ lesson }) => lesson.interview?.posting ?? '');
    expect(postings.some((p) => /Phaser/.test(p) && /PixiJS/.test(p))).toBe(true);
    expect(postings.some((p) => /\bGo\b/.test(p) && /Kubernetes/.test(p) && /AWS/.test(p))).toBe(true);
    expect(postings.some((p) => /Next\.js/.test(p) && /accessib/i.test(p) && !/Python/.test(p))).toBe(true);
    expect(postings.some((p) => /LLM/.test(p) && /pgvector/.test(p))).toBe(true);
  });

  it('build a real-call prompt for each persona from the job alone', () => {
    for (const { lesson } of lessons) {
      for (const p of lesson.interview?.personas ?? []) {
        const setup = resolveInterviewSetup(lesson.interview, { personaId: p.id });
        const { instruction } = buildInterviewSession({
          lesson: { title: lesson.title, sections: [{ title: 'Private notes', content: 'PRIVATE PREP NOTES' }], drills: [] },
          setup,
        });
        expect(instruction).toContain(lesson.interview?.posting);
        expect(instruction).toContain(p.role);
        expect(instruction).not.toContain('PRIVATE PREP NOTES');
      }
    }
  });
});
