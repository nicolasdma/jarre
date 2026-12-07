/**
 * /api/notes/[resourceId] and its canvas and layout routes against a fake data
 * layer (plan 6.1): what each asks `data.notes` for, the answers the client
 * reads (src/app/resource/[resourceId]/study-view.tsx), and the status of what
 * the data layer refuses. No backend.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataAccess } from '@/data';
import { DataError } from '@/data/errors';
import { FAKE_USER, fakeData } from '@/data/testing/fake';
import type { NoteSection } from '@/types/notes';

const session = vi.hoisted(() => ({ data: null as unknown as DataAccess }));

vi.mock('@/auth/session', () => ({
  getSession: async () => ({ user: FAKE_USER, forbidden: false, data: session.data, supabase: {} }),
}));

const notes = await import('../[resourceId]/route');
const canvas = await import('../[resourceId]/canvas/route');
const layout = await import('../[resourceId]/layout/route');

const params = { params: Promise.resolve({ resourceId: 'r1' }) };
const SECTIONS: NoteSection[] = [{ id: 's', title: 'T', order: 0, subsections: [{ id: 'ss', title: 'Sub', order: 0, content: 'hi' }] }];

function put(body: unknown): Request {
  return new Request('http://test/api/notes/r1', { method: 'PUT', body: JSON.stringify(body) });
}

beforeEach(() => {
  session.data = fakeData();
});

describe('GET /api/notes/[resourceId]', () => {
  it('answers the user\'s sections', async () => {
    const asked: string[] = [];
    session.data = fakeData({ notes: { sections: async (id) => { asked.push(id); return SECTIONS; } } });
    const response = await notes.GET(new Request('http://test/api/notes/r1'), params);
    expect(await response.json()).toEqual({ sections: SECTIONS });
    expect(asked).toEqual(['r1']);
  });

  it('answers empty sections without saved notes', async () => {
    session.data = fakeData({ notes: { sections: async () => [] } });
    expect(await (await notes.GET(new Request('http://test/api/notes/r1'), params)).json()).toEqual({ sections: [] });
  });

  it('is 500 when the data layer fails', async () => {
    session.data = fakeData({ notes: { sections: async () => { throw new Error('down'); } } });
    const response = await notes.GET(new Request('http://test/api/notes/r1'), params);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Failed to fetch notes' });
  });
});

describe('PUT /api/notes/[resourceId]', () => {
  it('saves the validated sections and echoes them', async () => {
    const saved: Array<[string, NoteSection[]]> = [];
    session.data = fakeData({ notes: { saveSections: async (id, sections) => { saved.push([id, sections]); } } });
    const response = await notes.PUT(put({ sections: SECTIONS }), params);
    expect(await response.json()).toEqual({ success: true, sections: SECTIONS });
    expect(saved).toEqual([['r1', SECTIONS]]);
  });

  it('refuses a malformed body before any write', async () => {
    const response = await notes.PUT(put({ sections: [{ id: '', title: 'T' }] }), params);
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe('Invalid notes format');
  });

  it('is 404 for a resource the user may not read and 400 over the size cap', async () => {
    session.data = fakeData({ notes: { saveSections: async () => { throw new DataError('not_found'); } } });
    expect((await notes.PUT(put({ sections: SECTIONS }), params)).status).toBe(404);
    session.data = fakeData({ notes: { saveSections: async () => { throw new DataError('invalid'); } } });
    expect((await notes.PUT(put({ sections: SECTIONS }), params)).status).toBe(400);
  });
});

describe('PUT /api/notes/[resourceId]/canvas', () => {
  it('saves the canvas snapshot', async () => {
    const saved: Array<[string, unknown]> = [];
    session.data = fakeData({ notes: { saveCanvas: async (id, data) => { saved.push([id, data]); } } });
    const snapshot = { store: { 'shape:a': { x: 1 } } };
    const response = await canvas.PUT(put({ canvas_data: snapshot }), params);
    expect(await response.json()).toEqual({ success: true });
    expect(saved).toEqual([['r1', snapshot]]);
  });

  it('refuses over 10 MB before any write, and over the stored cap after', async () => {
    const response = await canvas.PUT(put({ canvas_data: 'x'.repeat(10 * 1024 * 1024 + 1) }), params);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Canvas data exceeds 10MB limit' });
    session.data = fakeData({ notes: { saveCanvas: async () => { throw new DataError('invalid'); } } });
    expect((await canvas.PUT(put({ canvas_data: { big: true } }), params)).status).toBe(400);
  });

  it('is 404 for a resource the user may not read and 500 on an unexpected failure', async () => {
    session.data = fakeData({ notes: { saveCanvas: async () => { throw new DataError('not_found'); } } });
    expect((await canvas.PUT(put({ canvas_data: {} }), params)).status).toBe(404);
    session.data = fakeData({ notes: { saveCanvas: async () => { throw new Error('down'); } } });
    const failed = await canvas.PUT(put({ canvas_data: {} }), params);
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ error: 'Failed to save canvas' });
  });
});

describe('PUT /api/notes/[resourceId]/layout', () => {
  it('saves the split position', async () => {
    const saved: Array<[string, number]> = [];
    session.data = fakeData({ notes: { saveLayout: async (id, position) => { saved.push([id, position]); } } });
    const response = await layout.PUT(put({ split_position: 35 }), params);
    expect(await response.json()).toEqual({ success: true });
    expect(saved).toEqual([['r1', 35]]);
  });

  it('refuses a position outside 20..80 or not an integer before any write', async () => {
    for (const split_position of [10, 90, 40.5, '50']) {
      const response = await layout.PUT(put({ split_position }), params);
      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe('Invalid layout data');
    }
  });

  it('is 404 for a resource the user may not read', async () => {
    session.data = fakeData({ notes: { saveLayout: async () => { throw new DataError('not_found'); } } });
    expect((await layout.PUT(put({ split_position: 50 }), params)).status).toBe(404);
  });
});
