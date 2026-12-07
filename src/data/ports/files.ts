/**
 * The "files" port: lesson audio (plan 3.5). Front B.
 *
 * A path is the one `lesson_drills.audio_path` carries
 * (`<resource id>/<drill slug>.m4a`, `drillAudioPath` in
 * src/lib/lessons/lesson-format.ts). URLs do not expire.
 */

/** What an upload did: stored new bytes, found these bytes already at that path, or reused them from another path. */
export type AudioUploadResult = 'uploaded' | 'unchanged' | 'reused';

export interface AudioUpload {
  path: string;
  bytes: Uint8Array;
  /** `audio/mp4` for the m4a of the drills. */
  content_type: string;
}

export interface FilesPort {
  /** The URL of each path that has stored audio; a path without audio is not in the map. Signed-in user. */
  audioUrls(paths: string[]): Promise<Map<string, string>>;
  /** The audio URL of each drill of a lesson, by slug (null: no such drill, or no audio). At most 40 slugs. Signed-in user. */
  drillAudioUrls(resource_id: string, slugs: string[]): Promise<Record<string, string | null>>;
  /** Store a drill's audio at its path. Bytes already stored (same SHA-256) are never sent again. Service. */
  uploadAudio(upload: AudioUpload): Promise<AudioUploadResult>;
}
