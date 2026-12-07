/**
 * /api/annotations/[sectionId] against a fake data layer (plan 6.1): what each
 * method asks `data.notes` for, the answers the client reads
 * (src/components/annotated-content.tsx), and the status of what the data
 * layer refuses. No backend.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataAccess } from '@/data';
import { DataError } from '@/data/errors';
import type { Annotation, NewAnnotation } from '@/data/ports/notes';
import { FAKE_USER, fakeData } from '@/data/testing/fake';

const session = vi.hoisted(() => ({ data: null as unknown as DataAccess }));

vi.mock('@/auth/session', () => ({
  getSession: async () => ({ user: FAKE_USER, forbidden: false, data: session.data, supabase: {} }),
}));

const { GET, POST, PATCH, DELETE } = await import('../[sectionId]/route');

const SECTION = 'sec-1';
const params = { params: Promise.resolve({ sectionId: SECTION }) };

function annotation(overrides: Partial<Annotation> = {}): Annotation {
  return {
    id: 'a1',
    user_id: FAKE_USER.id,
    section_id: SECTION,
    selected_text: 'cache',
    prefix: '',
    suffix: '',
    segment_index: 0,
    note: null,
    created_at: '2026-12-07T00:00:00.000Z',
    updated_at: '2026-12-07T00:00:00.000Z',
    ...overrides,
  };
}

function request(method: string, body?: unknown): Request {
  return new Request(`http://test/api/annotations/${SECTION}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeEach(() => {
  session.data = fakeData();
});

describe('GET', () => {
  it('answers the user\'s annotations of the section as an array', async () => {
    const asked: string[] = [];
    session.data = fakeData({
      notes: {
        annotations: async (section_id) => {
          asked.push(section_id);
          return [annotation()];
        },
      },
    });
    const response = await GET(request('GET'), params);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([annotation()]);
    expect(asked).toEqual([SECTION]);
  });

  it('is 500 when the data layer fails unexpectedly', async () => {
    session.data = fakeData({ notes: { annotations: async () => { throw new Error('down'); } } });
    const response = await GET(request('GET'), params);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Failed to fetch annotations' });
  });
});

describe('POST', () => {
  function capture() {
    const created: Array<{ section_id: string; values: NewAnnotation }> = [];
    session.data = fakeData({
      notes: {
        createAnnotation: async (section_id, values) => {
          created.push({ section_id, values });
          return annotation({ ...values, section_id });
        },
      },
    });
    return created;
  }

  it('creates a highlight and answers it with 201', async () => {
    const created = capture();
    const response = await POST(request('POST', { selectedText: 'cache', prefix: 'a ', suffix: ' b', segmentIndex: 3 }), params);
    expect(response.status).toBe(201);
    expect(created).toEqual([
      { section_id: SECTION, values: { selected_text: 'cache', prefix: 'a ', suffix: ' b', segment_index: 3, note: null } },
    ]);
    expect((await response.json()).selected_text).toBe('cache');
  });

  it('creates a free note with an empty selection', async () => {
    const created = capture();
    const response = await POST(request('POST', { note: 'remember' }), params);
    expect(response.status).toBe(201);
    expect(created[0].values).toEqual({ selected_text: '', prefix: '', suffix: '', segment_index: 0, note: 'remember' });
  });

  it('refuses a highlight without segmentIndex and a free note without body, before any write', async () => {
    const created = capture();
    expect((await POST(request('POST', { selectedText: 'cache' }), params)).status).toBe(400);
    const empty = await POST(request('POST', {}), params);
    expect(empty.status).toBe(400);
    expect(await empty.json()).toEqual({ error: 'Free notes require a note body' });
    expect(created).toEqual([]);
  });

  it('is 404 for a section that does not exist', async () => {
    session.data = fakeData({ notes: { createAnnotation: async () => { throw new DataError('not_found'); } } });
    expect((await POST(request('POST', { note: 'x' }), params)).status).toBe(404);
  });
});

describe('PATCH', () => {
  it('updates the note and answers the row', async () => {
    const asked: Array<[string, string | null]> = [];
    session.data = fakeData({
      notes: {
        updateAnnotation: async (id, note) => {
          asked.push([id, note]);
          return annotation({ note });
        },
      },
    });
    const response = await PATCH(request('PATCH', { annotationId: 'a1', note: 'new' }), params);
    expect(response.status).toBe(200);
    expect((await response.json()).note).toBe('new');
    await PATCH(request('PATCH', { annotationId: 'a1' }), params);
    expect(asked).toEqual([['a1', 'new'], ['a1', null]]);
  });

  it('is 400 without annotationId and 404 for someone else\'s annotation', async () => {
    session.data = fakeData({ notes: { updateAnnotation: async () => { throw new DataError('not_found'); } } });
    expect((await PATCH(request('PATCH', { note: 'x' }), params)).status).toBe(400);
    expect((await PATCH(request('PATCH', { annotationId: 'theirs', note: 'x' }), params)).status).toBe(404);
  });
});

describe('DELETE', () => {
  it('removes the annotation and answers success', async () => {
    const removed: string[] = [];
    session.data = fakeData({ notes: { removeAnnotation: async (id) => { removed.push(id); } } });
    const response = await DELETE(request('DELETE', { annotationId: 'a1' }), params);
    expect(await response.json()).toEqual({ success: true });
    expect(removed).toEqual(['a1']);
  });

  it('answers success for one that is not there, as the filtered delete did', async () => {
    session.data = fakeData({ notes: { removeAnnotation: async () => { throw new DataError('not_found'); } } });
    const response = await DELETE(request('DELETE', { annotationId: 'gone' }), params);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });
  });

  it('is 400 without annotationId', async () => {
    expect((await DELETE(request('DELETE', {}), params)).status).toBe(400);
  });
});
