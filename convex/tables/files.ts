/**
 * Tables of the "files" domain (plan 3.5): lesson audio in Convex file storage.
 *
 * Shared file: closed in phase 0.
 */

import { defineTable } from 'convex/server';
import { v } from 'convex/values';

export const lessonAudioFields = {
  // The same path lesson_drills.audio_path carries (was the object name in the lesson-audio bucket).
  path: v.string(),
  storage_id: v.id('_storage'),
  sha256: v.string(),
  bytes: v.number(),
  content_type: v.string(),
  created_at: v.string(),
};

export const filesTables = {
  lesson_audio: defineTable(lessonAudioFields)
    // src/lib/lessons/drills.ts, src/app/api/feed/sign-audio (path to URL)
    .index('by_path', ['path'])
    // scripts/seed-lesson.ts (skip an upload whose bytes are already stored)
    .index('by_sha256', ['sha256']),
};
