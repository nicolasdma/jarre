/**
 * DataAccess: everything the app reads or writes, one port per domain (plan
 * 3.2). Routes, pages, libraries and scripts receive a `DataAccess` and never
 * learn which backend is behind it.
 *
 *   withAuth       hands `ctx.data`, bound to the signed-in user
 *   getSession()   hands `data`, the same
 *   dataForService()  for scripts and webhooks: no user, so only the methods
 *                  that take a `user_id` (or need none) work
 *
 * Shared file: closed in phase 0 (plan 5.1). A front fills its own
 * ports/<domain>.ts and convex/<domain>.ts and never edits this one.
 */

import { accountAdapter } from './convex/account';
import { billingAdapter } from './convex/billing';
import { asService, asUser, type AdapterContext, type Transport } from './convex/client';
import { contentAdapter } from './convex/content';
import { contentWriteAdapter } from './convex/contentWrite';
import { evaluationsAdapter } from './convex/evaluations';
import { filesAdapter } from './convex/files';
import { insightsAdapter } from './convex/insights';
import { notesAdapter } from './convex/notes';
import { pipelineAdapter } from './convex/pipeline';
import { progressAdapter } from './convex/progress';
import { reviewAdapter } from './convex/review';
import { screensAdapter } from './convex/screens';
import { translationsAdapter } from './convex/translations';
import { tutorMemoryAdapter } from './convex/tutorMemory';
import { usageAdapter } from './convex/usage';
import { userResourcesAdapter } from './convex/userResources';
import { voiceAdapter } from './convex/voice';
import type { AccountPort } from './ports/account';
import type { BillingPort } from './ports/billing';
import type { ContentPort } from './ports/content';
import type { ContentWritePort } from './ports/contentWrite';
import type { EvaluationsPort } from './ports/evaluations';
import type { FilesPort } from './ports/files';
import type { InsightsPort } from './ports/insights';
import type { NotesPort } from './ports/notes';
import type { PipelinePort } from './ports/pipeline';
import type { ProgressPort } from './ports/progress';
import type { ReviewPort } from './ports/review';
import type { ScreensPort } from './ports/screens';
import type { TranslationsPort } from './ports/translations';
import type { TutorMemoryPort } from './ports/tutorMemory';
import type { UsagePort } from './ports/usage';
import type { UserResourcesPort } from './ports/userResources';
import type { VoicePort } from './ports/voice';

export { DataError, isDataError, type DataErrorCode } from './errors';
export type { Language, Row, TableName } from './types';

export interface DataAccess {
  account: AccountPort;
  billing: BillingPort;
  content: ContentPort;
  contentWrite: ContentWritePort;
  evaluations: EvaluationsPort;
  files: FilesPort;
  insights: InsightsPort;
  notes: NotesPort;
  pipeline: PipelinePort;
  progress: ProgressPort;
  review: ReviewPort;
  screens: ScreensPort;
  translations: TranslationsPort;
  tutorMemory: TutorMemoryPort;
  usage: UsagePort;
  userResources: UserResourcesPort;
  voice: VoicePort;
}

export type Domain = keyof DataAccess;

function build(ctx: AdapterContext): DataAccess {
  return {
    account: accountAdapter(ctx),
    billing: billingAdapter(ctx),
    content: contentAdapter(ctx),
    contentWrite: contentWriteAdapter(ctx),
    evaluations: evaluationsAdapter(ctx),
    files: filesAdapter(ctx),
    insights: insightsAdapter(ctx),
    notes: notesAdapter(ctx),
    pipeline: pipelineAdapter(ctx),
    progress: progressAdapter(ctx),
    review: reviewAdapter(ctx),
    screens: screensAdapter(ctx),
    translations: translationsAdapter(ctx),
    tutorMemory: tutorMemoryAdapter(ctx),
    usage: usageAdapter(ctx),
    userResources: userResourcesAdapter(ctx),
    voice: voiceAdapter(ctx),
  };
}

/** Data for the user this access token belongs to. The transport is only passed by tests. */
export function dataForUser(token: string | null, transport?: Transport): DataAccess {
  return build({ user: asUser(token, transport), service: asService(transport) });
}

/** Data for a script or a webhook: no user. */
export function dataForService(transport?: Transport): DataAccess {
  return build({ user: asUser(null, transport), service: asService(transport) });
}
