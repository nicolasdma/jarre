/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as account from "../account.js";
import type * as auth from "../auth.js";
import type * as billing from "../billing.js";
import type * as content from "../content.js";
import type * as contentWrite from "../contentWrite.js";
import type * as evaluations from "../evaluations.js";
import type * as files from "../files.js";
import type * as insights from "../insights.js";
import type * as lib_access from "../lib/access.js";
import type * as lib_errors from "../lib/errors.js";
import type * as lib_functions from "../lib/functions.js";
import type * as lib_limits from "../lib/limits.js";
import type * as lib_rows from "../lib/rows.js";
import type * as migrate from "../migrate.js";
import type * as model_concepts from "../model/concepts.js";
import type * as model_consumption from "../model/consumption.js";
import type * as model_content from "../model/content.js";
import type * as model_mastery from "../model/mastery.js";
import type * as model_review from "../model/review.js";
import type * as model_usage from "../model/usage.js";
import type * as model_xp from "../model/xp.js";
import type * as notes from "../notes.js";
import type * as pipeline from "../pipeline.js";
import type * as progress from "../progress.js";
import type * as review from "../review.js";
import type * as screens from "../screens.js";
import type * as tables_account from "../tables/account.js";
import type * as tables_content from "../tables/content.js";
import type * as tables_defaults from "../tables/defaults.js";
import type * as tables_evaluations from "../tables/evaluations.js";
import type * as tables_files from "../tables/files.js";
import type * as tables_notes from "../tables/notes.js";
import type * as tables_progress from "../tables/progress.js";
import type * as tables_review from "../tables/review.js";
import type * as tables_translations from "../tables/translations.js";
import type * as tables_userResources from "../tables/userResources.js";
import type * as tables_validators from "../tables/validators.js";
import type * as tables_voice from "../tables/voice.js";
import type * as translations from "../translations.js";
import type * as tutorMemory from "../tutorMemory.js";
import type * as usage from "../usage.js";
import type * as userResources from "../userResources.js";
import type * as users from "../users.js";
import type * as voice from "../voice.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  account: typeof account;
  auth: typeof auth;
  billing: typeof billing;
  content: typeof content;
  contentWrite: typeof contentWrite;
  evaluations: typeof evaluations;
  files: typeof files;
  insights: typeof insights;
  "lib/access": typeof lib_access;
  "lib/errors": typeof lib_errors;
  "lib/functions": typeof lib_functions;
  "lib/limits": typeof lib_limits;
  "lib/rows": typeof lib_rows;
  migrate: typeof migrate;
  "model/concepts": typeof model_concepts;
  "model/consumption": typeof model_consumption;
  "model/content": typeof model_content;
  "model/mastery": typeof model_mastery;
  "model/review": typeof model_review;
  "model/usage": typeof model_usage;
  "model/xp": typeof model_xp;
  notes: typeof notes;
  pipeline: typeof pipeline;
  progress: typeof progress;
  review: typeof review;
  screens: typeof screens;
  "tables/account": typeof tables_account;
  "tables/content": typeof tables_content;
  "tables/defaults": typeof tables_defaults;
  "tables/evaluations": typeof tables_evaluations;
  "tables/files": typeof tables_files;
  "tables/notes": typeof tables_notes;
  "tables/progress": typeof tables_progress;
  "tables/review": typeof tables_review;
  "tables/translations": typeof tables_translations;
  "tables/userResources": typeof tables_userResources;
  "tables/validators": typeof tables_validators;
  "tables/voice": typeof tables_voice;
  translations: typeof translations;
  tutorMemory: typeof tutorMemory;
  usage: typeof usage;
  userResources: typeof userResources;
  users: typeof users;
  voice: typeof voice;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  auth: import("@convex-dev/auth/_generated/component.js").ComponentApi<"auth">;
  authGoogle: import("@convex-dev/auth/components/google/_generated/component.js").ComponentApi<"authGoogle">;
};
