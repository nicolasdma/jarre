import { describe, expect, it } from 'vitest';
import {
  CURRICULUM_TRACKS,
  noteTrackUsed,
  orderTracks,
  parseRecentTracks,
  parseTrack,
  serializeRecentTracks,
} from '../curriculum-tracks';

describe('curriculum tracks', () => {
  it('an unknown or missing track is the default', () => {
    expect(parseTrack('entrevistas')).toBe('entrevistas');
    expect(parseTrack('nope')).toBe('ai');
    expect(parseTrack(undefined)).toBe('ai');
  });

  it('reads the cookie: known tracks only, no repeats, in order', () => {
    expect(parseRecentTracks('ana, entrevistas,bogus,ana')).toEqual(['ana', 'entrevistas']);
    expect(parseRecentTracks('')).toEqual([]);
    expect(parseRecentTracks(null)).toEqual([]);
  });

  it('using a track moves it to the front', () => {
    expect(noteTrackUsed(['ana', 'ai'], 'entrevistas')).toEqual(['entrevistas', 'ana', 'ai']);
    expect(noteTrackUsed(['ana', 'entrevistas', 'ai'], 'ai')).toEqual(['ai', 'ana', 'entrevistas']);
  });

  it('orders every track once: used by recency, then the catalog order', () => {
    expect(orderTracks([])).toEqual([...CURRICULUM_TRACKS]);
    expect(orderTracks(['entrevistas', 'ana'])).toEqual(['entrevistas', 'ana', 'ai', 'travel', 'aventura']);
    expect(orderTracks(parseRecentTracks(serializeRecentTracks(noteTrackUsed(['ana'], 'travel'))))).toEqual([
      'travel', 'ana', 'ai', 'aventura', 'entrevistas',
    ]);
  });
});
