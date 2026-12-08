/**
 * The "notes" adapter: implements the port by calling convex/notes.ts as the
 * signed-in user (plan 5.3, front G).
 */

import type { NoteSection } from '@/types/notes';
import { api } from '../../../convex/_generated/api';
import type { NotesPort } from '../ports/notes';
import type { AdapterContext } from './client';

export function notesAdapter({ user }: AdapterContext): NotesPort {
  return {
    annotations: (section_id) => user.query(api.notes.annotations, { section_id }),
    createAnnotation: (section_id, annotation) => user.mutation(api.notes.createAnnotation, { section_id, ...annotation }),
    updateAnnotation: (annotation_id, note) => user.mutation(api.notes.updateAnnotation, { annotation_id, note }),
    removeAnnotation: async (annotation_id) => {
      await user.mutation(api.notes.removeAnnotation, { annotation_id });
    },

    sections: async (resource_id) => (await user.query(api.notes.sections, { resource_id })) as NoteSection[],
    saveSections: async (resource_id, sections) => {
      await user.mutation(api.notes.saveSections, { resource_id, sections });
    },
    saveCanvas: async (resource_id, canvas_data) => {
      await user.mutation(api.notes.saveCanvas, { resource_id, canvas_data: canvas_data ?? null });
    },
    saveLayout: async (resource_id, split_position) => {
      await user.mutation(api.notes.saveLayout, { resource_id, split_position });
    },

    studyPage: (resource_id) => user.query(api.notes.studyPage, { resource_id }),
  };
}
