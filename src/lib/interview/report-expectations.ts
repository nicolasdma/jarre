/**
 * What a known call's report must and must not say, as data: the replay
 * script (scripts/replay-interview-report.ts --expect <file>) and the tests
 * check a report against a list of these. The list belongs to the case (a
 * lesson author keeps it next to the lesson); Jarre only knows the kinds of
 * check. Patterns are case-insensitive regular expressions.
 *
 * Kinds:
 * - `not_flagged`: no claim called false or an overclaim says it.
 * - `heard_only`: it is under "say it clearly" and nowhere in what was scored.
 * - `not_scored`: no scored question asks it.
 * - `some_full_score`: at least one question scored 3 of 3.
 * - `missing`: the question that matches lists each pattern as missing, and
 *   (with `below`) scores under that.
 * - `credited`: the question that matches lists none of the patterns as
 *   missing, and (with `at_least`) scores that or more.
 * - `low`: the question that matches scores `at_most` or less.
 * - `order_problem`: the question that matches has an order problem.
 * - `no_order_problem`: the question that matches has none.
 * - `flagged`: a claim that matches is called false or an overclaim.
 */

import { z } from 'zod';
import type { InterviewReport } from './report';

const pattern = z.string().min(1);

export const ReportExpectationSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('not_flagged'), label: z.string(), said: pattern }),
  z.object({ kind: z.literal('heard_only'), label: z.string(), heard: pattern }),
  z.object({ kind: z.literal('not_scored'), label: z.string(), question: pattern }),
  z.object({ kind: z.literal('some_full_score'), label: z.string() }),
  z.object({ kind: z.literal('missing'), label: z.string(), question: pattern, points: z.array(pattern).min(1), below: z.number().int().min(1).max(3).optional() }),
  z.object({ kind: z.literal('credited'), label: z.string(), question: pattern, points: z.array(pattern).min(1), at_least: z.number().int().min(1).max(3).optional() }),
  z.object({ kind: z.literal('low'), label: z.string(), question: pattern, at_most: z.number().int().min(0).max(2) }),
  z.object({ kind: z.literal('order_problem'), label: z.string(), question: pattern }),
  z.object({ kind: z.literal('no_order_problem'), label: z.string(), question: pattern }),
  z.object({ kind: z.literal('flagged'), label: z.string(), said: pattern }),
]);

export const ReportExpectationsSchema = z.object({ about: z.string().optional(), checks: z.array(ReportExpectationSchema).min(1) });

export type ReportExpectation = z.infer<typeof ReportExpectationSchema>;

export function checkReport(report: InterviewReport, checks: readonly ReportExpectation[]): { label: string; ok: boolean }[] {
  const re = (p: string) => new RegExp(p, 'i');
  const flagged = report.claims.map((c) => c.said);
  const scoredText = report.questions.flatMap((q) => [q.question, q.good, q.better, ...q.missing, ...q.could_add, q.order_problem ?? '']).join(' \n ');
  const question = (p: string) => report.questions.find((q) => re(p).test(q.question));
  return checks.map((c) => {
    switch (c.kind) {
      case 'not_flagged':
        return { label: c.label, ok: !flagged.some((s) => re(c.said).test(s)) };
      case 'heard_only':
        return {
          label: c.label,
          ok: report.terms.some((t) => re(c.heard).test(t.heard)) && !re(c.heard).test(scoredText) && !flagged.some((s) => re(c.heard).test(s)) && !report.language.some((l) => re(c.heard).test(l.said)),
        };
      case 'not_scored':
        return { label: c.label, ok: !question(c.question) };
      case 'some_full_score':
        return { label: c.label, ok: report.questions.some((q) => q.score === 3) };
      case 'missing': {
        const q = question(c.question);
        const missing = q?.missing.join(' \n ') ?? '';
        return { label: c.label, ok: !!q && c.points.every((p) => re(p).test(missing)) && (c.below === undefined || q.score < c.below) };
      }
      case 'credited': {
        const q = question(c.question);
        const missing = q?.missing.join(' \n ') ?? '';
        return { label: c.label, ok: !!q && !c.points.some((p) => re(p).test(missing)) && (c.at_least === undefined || q.score >= c.at_least) };
      }
      case 'low': {
        const q = question(c.question);
        return { label: c.label, ok: !!q && q.score <= c.at_most };
      }
      case 'order_problem':
        return { label: c.label, ok: !!question(c.question)?.order_problem };
      case 'no_order_problem': {
        const q = question(c.question);
        return { label: c.label, ok: !!q && !q.order_problem };
      }
      case 'flagged':
        return { label: c.label, ok: report.claims.some((cl) => re(c.said).test(cl.said)) };
    }
  });
}
