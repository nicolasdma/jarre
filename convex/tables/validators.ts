/**
 * Shared validators: the nine Postgres enums as literal unions with the same
 * values (plan 3.6), and `nullable` for a column that was nullable.
 */

import { v, type Validator } from 'convex/values';

/** A column that was nullable in Postgres: the row keeps `null`, never a missing field. */
export function nullable<T, F extends string>(validator: Validator<T, 'required', F>) {
  return v.union(validator, v.null());
}

export const evaluationStatusValues = ['in_progress', 'completed', 'abandoned'] as const;
export const evaluationStatus = v.union(v.literal('in_progress'), v.literal('completed'), v.literal('abandoned'));

export const evaluationTypeValues = ['explanation', 'scenario', 'error_detection', 'connection', 'tradeoff', 'design'] as const;
export const evaluationType = v.union(v.literal('explanation'), v.literal('scenario'), v.literal('error_detection'), v.literal('connection'), v.literal('tradeoff'), v.literal('design'));

export const masteryLevelValues = ['0', '1', '2', '3', '4'] as const;
export const masteryLevel = v.union(v.literal('0'), v.literal('1'), v.literal('2'), v.literal('3'), v.literal('4'));

export const masteryTriggerTypeValues = ['evaluation', 'project', 'manual', 'decay', 'micro_test', 'voice_evaluation', 'teach_session'] as const;
export const masteryTriggerType = v.union(v.literal('evaluation'), v.literal('project'), v.literal('manual'), v.literal('decay'), v.literal('micro_test'), v.literal('voice_evaluation'), v.literal('teach_session'));

export const projectStatusValues = ['not_started', 'in_progress', 'completed'] as const;
export const projectStatus = v.union(v.literal('not_started'), v.literal('in_progress'), v.literal('completed'));

export const questionBankTypeValues = ['definition', 'fact', 'property', 'guarantee', 'complexity', 'comparison', 'scenario', 'limitation', 'error_spot'] as const;
export const questionBankType = v.union(v.literal('definition'), v.literal('fact'), v.literal('property'), v.literal('guarantee'), v.literal('complexity'), v.literal('comparison'), v.literal('scenario'), v.literal('limitation'), v.literal('error_spot'));

export const resourceTypeValues = ['paper', 'book', 'video', 'course', 'article', 'lecture'] as const;
export const resourceType = v.union(v.literal('paper'), v.literal('book'), v.literal('video'), v.literal('course'), v.literal('article'), v.literal('lecture'));

export const reviewRatingValues = ['wrong', 'hard', 'good', 'easy'] as const;
export const reviewRating = v.union(v.literal('wrong'), v.literal('hard'), v.literal('good'), v.literal('easy'));

export const studyPhaseValues = ['1', '1.5', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '0'] as const;
export const studyPhase = v.union(v.literal('1'), v.literal('1.5'), v.literal('2'), v.literal('3'), v.literal('4'), v.literal('5'), v.literal('6'), v.literal('7'), v.literal('8'), v.literal('9'), v.literal('10'), v.literal('11'), v.literal('0'));

