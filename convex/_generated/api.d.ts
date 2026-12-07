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
import type * as lib_access from "../lib/access.js";
import type * as lib_errors from "../lib/errors.js";
import type * as lib_functions from "../lib/functions.js";
import type * as lib_rows from "../lib/rows.js";
import type * as model_consumption from "../model/consumption.js";
import type * as model_content from "../model/content.js";
import type * as model_mastery from "../model/mastery.js";
import type * as model_review from "../model/review.js";
import type * as model_usage from "../model/usage.js";
import type * as model_xp from "../model/xp.js";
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
import type * as users from "../users.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  account: typeof account;
  auth: typeof auth;
  "lib/access": typeof lib_access;
  "lib/errors": typeof lib_errors;
  "lib/functions": typeof lib_functions;
  "lib/rows": typeof lib_rows;
  "model/consumption": typeof model_consumption;
  "model/content": typeof model_content;
  "model/mastery": typeof model_mastery;
  "model/review": typeof model_review;
  "model/usage": typeof model_usage;
  "model/xp": typeof model_xp;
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
  users: typeof users;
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
