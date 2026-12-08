/**
 * The "notes" port (plan 5.3, front G): a user's annotations on lesson
 * sections and the notes, canvas and split position the user keeps for each
 * resource. Every method acts for the signed-in user; someone else's
 * annotation, or a resource the user may not read, fails `not_found`.
 */

import type { NoteSection } from '@/types/notes';
import type { Row } from '../types';

export type Annotation = Row<'section_annotations'>;

/** What a new annotation carries: a highlight (selected text and its place) or a free note (empty text). */
export type NewAnnotation = Pick<Annotation, 'selected_text' | 'prefix' | 'suffix' | 'segment_index' | 'note'>;

/** What the study page of a resource reads, in one call. */
export interface StudyPage {
  resource: Pick<Row<'resources'>, 'title' | 'url' | 'start_page' | 'end_page'>;
  /** The saved canvas snapshot, or null. */
  canvas_data: unknown;
  /** The split pane position, 50 without a saved one. */
  split_position: number;
  /** Whether the lesson has practice drills. */
  has_drills: boolean;
}

export interface NotesPort {
  /** The user's annotations on a section, oldest first. */
  annotations(section_id: string): Promise<Annotation[]>;
  /** Fails `not_found` if the section does not exist. */
  createAnnotation(section_id: string, annotation: NewAnnotation): Promise<Annotation>;
  /** Set the note of one of the user's annotations. */
  updateAnnotation(annotation_id: string, note: string | null): Promise<Annotation>;
  removeAnnotation(annotation_id: string): Promise<void>;

  /** The user's note sections for a resource; empty without saved notes. */
  sections(resource_id: string): Promise<NoteSection[]>;
  /**
   * Each save writes only its own column and keeps the other two. Over the
   * size a stored note may have, they fail `invalid`.
   */
  saveSections(resource_id: string, sections: NoteSection[]): Promise<void>;
  saveCanvas(resource_id: string, canvas_data: unknown): Promise<void>;
  /** An integer from 20 to 80. */
  saveLayout(resource_id: string, split_position: number): Promise<void>;

  /** The study page's resource and the user's canvas and layout; null if the resource is not readable. */
  studyPage(resource_id: string): Promise<StudyPage | null>;
}
