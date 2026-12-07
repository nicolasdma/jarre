/**
 * convex/translations.ts: the translation cache is the server's own (service
 * functions). A put replaces what there was, bumps the lesson's version and
 * records what it cost; nothing is readable or writable without the key.
 */

import { describe, expect, it } from 'vitest';
import { api } from '../../convex/_generated/api';
import { getRow, insertRow } from '../../convex/lib/rows';
import { errorCode, harness, OWNER, service, wrongService, type TestConvex } from './harness';

async function seed(t: TestConvex) {
  await t.run(async (ctx) => {
    await insertRow(ctx, 'resources', { id: 'r1', title: 'Lesson', type: 'paper', phase: '1' });
    await insertRow(ctx, 'resource_sections', {
      id: 's1',
      resource_id: 'r1',
      concept_id: 'c1',
      section_title: 'Uno',
      sort_order: 1,
      content_markdown: 'uno',
    });
    await insertRow(ctx, 'resource_sections', {
      id: 's2',
      resource_id: 'r1',
      concept_id: 'c1',
      section_title: 'Dos',
      sort_order: 2,
      content_markdown: 'dos',
    });
    await insertRow(ctx, 'inline_quizzes', {
      id: 'q1',
      section_id: 's1',
      resource_id: 'r1',
      position_after_heading: 'h',
      format: 'mc',
      question_text: '¿Qué?',
      correct_answer: 'a',
      explanation: 'porque',
    });
  });
}

const version = (t: TestConvex) => t.run(async (ctx) => (await getRow(ctx, 'resources', 'r1'))?.content_version);
const tokens = (t: TestConvex) =>
  t.run(async (ctx) => (await ctx.db.query('token_usage').collect()).map((u) => [u.category, u.tokens]));

describe('translations: sections', () => {
  it('reads the sections and caches a translation, replacing it on a second put', async () => {
    const { t, anonymous } = await harness();
    await seed(t);
    const empty = await anonymous.query(api.translations.getSections, { ...service, resource_id: 'r1', language: 'en' });
    expect(empty.sections.map((s) => s.id)).toEqual(['s1', 's2']);
    expect(empty.translations).toEqual([]);

    const put = { section_id: 's1', language: 'en', section_title: 'One', content_markdown: 'one', content_hash: 'h1' };
    await anonymous.mutation(api.translations.putSection, { ...service, ...put });
    await anonymous.mutation(api.translations.putSection, {
      ...service,
      ...put,
      content_markdown: 'one, again',
      content_hash: 'h2',
      spent: { user_id: OWNER.id, category: 'translation-sections', tokens: 42 },
    });
    const read = await anonymous.query(api.translations.getSections, { ...service, resource_id: 'r1', language: 'en' });
    expect(read.translations).toEqual([
      { section_id: 's1', section_title: 'One', content_markdown: 'one, again', content_hash: 'h2' },
    ]);
    expect((await anonymous.query(api.translations.getSections, { ...service, resource_id: 'r1', language: 'fr' })).translations).toEqual([]);
    expect(await t.run(async (ctx) => (await ctx.db.query('section_translations').collect()).length)).toBe(1);
    expect(await version(t)).toBe(3);
    expect(await tokens(t)).toEqual([['translation-sections', 42]]);
  });

  it('refuses a put for a section that does not exist', async () => {
    const { t, anonymous } = await harness();
    await seed(t);
    expect(
      await errorCode(
        anonymous.mutation(api.translations.putSection, {
          ...service,
          section_id: 'nope',
          language: 'en',
          section_title: 'x',
          content_markdown: 'x',
          content_hash: 'x',
        }),
      ),
    ).toBe('not_found');
  });
});

describe('translations: activate data and quizzes', () => {
  it('cache the activate data of a resource and a quiz, and bump the lesson', async () => {
    const { t, anonymous } = await harness();
    await seed(t);
    expect(await anonymous.query(api.translations.getResource, { ...service, resource_id: 'r1', language: 'en' })).toBeNull();
    await anonymous.mutation(api.translations.putResource, {
      ...service,
      resource_id: 'r1',
      language: 'en',
      activate_data: { summary: 'S' },
      content_hash: 'a1',
    });
    expect(await anonymous.query(api.translations.getResource, { ...service, resource_id: 'r1', language: 'en' })).toEqual({
      activate_data: { summary: 'S' },
      content_hash: 'a1',
    });

    await anonymous.mutation(api.translations.putQuiz, {
      ...service,
      quiz_id: 'q1',
      language: 'en',
      question_text: 'What?',
      options: [{ label: 'a', text: 'A' }],
      explanation: 'because',
      justification_hint: null,
      content_hash: 'q',
      spent: { user_id: OWNER.id, category: 'translation-quizzes', tokens: 7 },
    });
    const quizzes = await anonymous.query(api.translations.getQuizzes, { ...service, quiz_ids: ['q1', 'q2'], language: 'en' });
    expect(quizzes).toEqual([
      {
        quiz_id: 'q1',
        question_text: 'What?',
        options: [{ label: 'a', text: 'A' }],
        explanation: 'because',
        justification_hint: null,
        content_hash: 'q',
      },
    ]);
    expect(await version(t)).toBe(3);
    expect(await tokens(t)).toEqual([['translation-quizzes', 7]]);
  });
});

describe('translations: only the service', () => {
  it('refuses a wrong key, a signed-in user with no key and an account off the list', async () => {
    const { t, anonymous, owner, outsider } = await harness();
    await seed(t);
    const args = { resource_id: 'r1', language: 'en' };
    expect(await errorCode(anonymous.query(api.translations.getSections, { ...wrongService, ...args }))).toBe('forbidden');
    expect(await errorCode(owner.query(api.translations.getResource, { ...wrongService, ...args }))).toBe('forbidden');
    expect(await errorCode(outsider.query(api.translations.getQuizzes, { ...wrongService, quiz_ids: ['q1'], language: 'en' }))).toBe(
      'forbidden',
    );
    expect(
      await errorCode(
        owner.mutation(api.translations.putResource, {
          ...wrongService,
          ...args,
          activate_data: {},
          content_hash: 'x',
        }),
      ),
    ).toBe('forbidden');
    expect(await t.run(async (ctx) => (await ctx.db.query('resource_translations').collect()).length)).toBe(0);
    expect(await version(t)).toBe(1);
  });
});
