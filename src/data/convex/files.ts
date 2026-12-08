/**
 * The "files" adapter: implements the port with convex/files.ts. The bytes of
 * an upload go straight to Convex file storage through an upload URL, never
 * through a function's arguments (convex/files.ts explains the three steps).
 */

import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { DataError } from '../errors';
import type { AudioUpload, AudioUploadResult, FilesPort } from '../ports/files';
import type { AdapterContext } from './client';

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** POST the bytes to an upload URL; Convex answers with the storage id. */
async function postBytes(url: string, { bytes, content_type, path }: AudioUpload): Promise<Id<'_storage'>> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': content_type },
    body: bytes as Uint8Array<ArrayBuffer>,
  });
  if (!response.ok) throw new Error(`upload ${path}: HTTP ${response.status}`);
  const { storageId } = (await response.json()) as { storageId?: string };
  if (!storageId) throw new DataError('invalid', `upload ${path}: no storage id in the answer`);
  return storageId as Id<'_storage'>;
}

export function filesAdapter({ user, service }: AdapterContext): FilesPort {
  return {
    audioUrls: async (paths) => {
      if (paths.length === 0) return new Map();
      const rows = await user.query(api.files.audioUrls, { paths });
      return new Map(rows.map((r) => [r.path, r.url]));
    },

    drillAudioUrls: async (resource_id, slugs) => {
      const rows = await user.query(api.files.drillAudio, { resource_id, slugs });
      const out: Record<string, string | null> = {};
      for (const r of rows) out[r.slug] = r.url;
      return out;
    },

    uploadAudio: async (upload): Promise<AudioUploadResult> => {
      const sha256 = await sha256Hex(upload.bytes);
      const announced = { path: upload.path, sha256, bytes: upload.bytes.byteLength, content_type: upload.content_type };
      const begin = await service.mutation(api.files.beginAudioUpload, announced);
      if (begin.kind !== 'upload') return begin.kind;
      const storage_id = await postBytes(begin.upload_url, upload);
      await service.mutation(api.files.registerAudio, { ...announced, storage_id });
      return 'uploaded';
    },
  };
}
