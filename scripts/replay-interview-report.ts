#!/usr/bin/env tsx
/**
 * Run the interview report (src/lib/interview/run-report.ts, the same steps
 * as POST /api/interview/report) on a stored call, from a lesson JSON.
 *
 *   npx tsx scripts/replay-interview-report.ts --lesson <lesson.json> --transcript <call.json> [--expect <checks.json>] [--persona <id>] [--depth 1|2|3] [--style guided|real-call] [--out <dir>] [--live | --from <dir>]
 *
 * <call.json>: `{ lines: [{ role: 'user' | 'model', text, timestamp? }], persona?, depth?, style? }`
 * (what `npx convex data voice_transcripts` gives for a session, ordered by
 * `client_seq`); the call's own persona, depth and style are used unless the
 * flags say otherwise.
 *
 * Without --live it calls nothing: it prints the size of both prompts (the
 * judgement's from an empty reading). With --live it calls DeepSeek at least
 * twice (the reading and the judgement, with DEEPSEEK_API_KEY from .env /
 * .env.local; a step whose answer cannot be settled is asked once more),
 * writes the raw answers, reading.json, report.json and the prompts to <out>
 * (default .tmp/interview-replay/<time>), prints the report and, with
 * --expect, checks it against that case's list (src/lib/interview/
 * report-expectations.ts; the list lives with the lesson, not here) and exits
 * 1 if a check fails. Every run costs money: say that it ran.
 *
 * With --from <dir> it calls nothing and settles, with today's code, the raw
 * answers a live run saved there (reading.raw.json, judgement.raw.json): a
 * change to steps B or D is measured on the same model answers, for free.
 */

import { config as loadEnv } from 'dotenv';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { LessonSchema, normalizeSectionMarkdown } from '../src/lib/lessons/lesson-format';
import { resolveInterviewSetup } from '../src/lib/interview/personas';
import { buildCallReadingMessages, type TimedTranscriptLine } from '../src/lib/interview/call-reading';
import { runInterviewReport, type ReportStep } from '../src/lib/interview/run-report';
import { buildJudgementMessages, INTERVIEW_REPORT_VERSION } from '../src/lib/interview/report';
import { checkReport, ReportExpectationsSchema } from '../src/lib/interview/report-expectations';
import { TOKEN_BUDGETS } from '../src/lib/constants';
import { callDeepSeek } from '../src/lib/llm/deepseek';

interface Args {
  lesson: string;
  transcript: string;
  persona?: string;
  depth?: number;
  style?: string;
  out?: string;
  expect?: string;
  from?: string;
  live: boolean;
}

function parseArgs(argv: string[]): Args {
  const value = (flag: string) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const lesson = value('--lesson');
  const transcript = value('--transcript');
  if (!lesson || !transcript) {
    console.error('usage: npx tsx scripts/replay-interview-report.ts --lesson <lesson.json> --transcript <call.json> [--expect checks.json] [--persona id] [--depth n] [--style s] [--out dir] [--live | --from dir]');
    process.exit(2);
  }
  const depth = value('--depth');
  return { lesson, transcript, persona: value('--persona'), depth: depth ? Number(depth) : undefined, style: value('--style'), out: value('--out'), expect: value('--expect'), from: value('--from'), live: argv.includes('--live') };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  loadEnv({ path: '.env' });
  loadEnv({ path: '.env.local', override: true });

  const lesson = LessonSchema.parse(JSON.parse(readFileSync(resolve(args.lesson), 'utf8')));
  const call = JSON.parse(readFileSync(resolve(args.transcript), 'utf8')) as {
    lines: { role: 'user' | 'model'; text: string; timestamp?: string }[];
    persona?: string;
    depth?: number;
    style?: string;
  };
  const setup = resolveInterviewSetup(lesson.interview, {
    personaId: args.persona ?? call.persona,
    depth: args.depth ?? call.depth,
    style: args.style ?? call.style,
  });
  const transcript: TimedTranscriptLine[] = call.lines.map((l) => ({ role: l.role, text: l.text, startedAt: l.timestamp }));
  const drills = lesson.drills.map((d) => ({ slug: d.id, title: d.title, text_en: d.text_en }));
  const sections = lesson.concepts.map((c) => ({ title: c.section.title, content: normalizeSectionMarkdown(c.section.markdown), concept_id: c.id }));

  const expectations = args.expect ? ReportExpectationsSchema.parse(JSON.parse(readFileSync(resolve(args.expect), 'utf8'))).checks : null;
  console.log(`Lesson ${lesson.id}: ${setup.style}, ${setup.persona.name}, depth ${setup.depth}; ${setup.learner.facts.length} facts, ${setup.learner.gaps.length} gaps, ${setup.keyTerms.length} glossary terms; ${transcript.length} lines`);
  if (!args.live && !args.from) {
    const reading = buildCallReadingMessages({ setup, drills, transcript });
    const empty = { turns: [], repairs: [], unclear: [], rejected: [], meant: transcript.map((l) => l.text), drift: [] };
    const judgement = buildJudgementMessages({ setup, reading: empty, drills, sections: [] });
    const size = (m: { system: string; user: string }) => m.system.length + m.user.length;
    console.log(`Reading prompt: ${size(reading)} characters; judgement prompt before the turns and sections: ${size(judgement)}. Nothing was called: add --live to run it (two DeepSeek calls).`);
    return;
  }

  const from = args.from ? resolve(args.from) : null;
  const out = resolve(args.out ?? (from ? join(from, 'resettled') : join('.tmp', 'interview-replay', new Date().toISOString().replace(/[:.]/g, '-'))));
  mkdirSync(out, { recursive: true });
  let tokens = 0;
  const attempts: Record<ReportStep, number> = { reading: 0, judgement: 0 };
  const call_ = async (step: ReportStep, messages: { system: string; user: string }) => {
    if (from) return JSON.parse(readFileSync(join(from, `${step}.raw.json`), 'utf8')) as unknown;
    const n = ++attempts[step];
    const name = n === 1 ? step : `${step}.${n}`;
    writeFileSync(join(out, `${name}.prompt.txt`), `${messages.system}\n\n=== USER ===\n\n${messages.user}\n`);
    const { content, tokensUsed } = await callDeepSeek({
      messages: [
        { role: 'system', content: messages.system },
        { role: 'user', content: messages.user },
      ],
      temperature: step === 'reading' ? 0 : 0.2,
      maxTokens: step === 'reading' ? TOKEN_BUDGETS.INTERVIEW_READING : TOKEN_BUDGETS.INTERVIEW_REPORT,
      responseFormat: 'json',
      timeoutMs: 180_000,
      retryOnTimeout: true,
    });
    tokens += tokensUsed;
    writeFileSync(join(out, `${name}.raw.json`), content);
    return JSON.parse(content) as unknown;
  };
  const { reading, report } = await runInterviewReport({ setup, drills, sections, transcript, model: call_ });
  writeFileSync(join(out, 'reading.json'), `${JSON.stringify(reading, null, 1)}\n`);
  writeFileSync(join(out, 'report.json'), `${JSON.stringify(report, null, 1)}\n`);

  if (!from) writeFileSync(join(out, 'run.json'), `${JSON.stringify({ at: new Date().toISOString(), prompt_version: INTERVIEW_REPORT_VERSION, tokens, attempts }, null, 1)}\n`);
  console.log(`\nTotal ${report.total}/${report.max} · ${tokens} tokens · ${out}`);
  console.log(report.summary);
  for (const q of report.questions) {
    console.log(`\n[${q.score}/3] T${q.turn} ${q.question}`);
    if (q.good) console.log(`  bien: ${q.good}`);
    if (q.missing.length) console.log(`  faltó: ${q.missing.join(' · ')}`);
    if (q.order_problem) console.log(`  orden: ${q.order_problem}`);
    if (q.could_add.length) console.log(`  para sumar: ${q.could_add.join(' · ')}`);
  }
  for (const u of report.unheard) console.log(`\n[no se escuchó] T${u.turn} ${u.question} (oído: "${u.heard}"${u.asked > 1 ? `, preguntada ${u.asked} veces` : ''})`);
  if (report.other_language_lines) console.log(`\notro idioma: ${report.other_language_lines} líneas del candidato`);
  for (const c of report.claims) console.log(`\n${c.verdict}: ${c.said} → ${c.right} [${c.refs.join(', ')}]`);
  if (report.unverified.length) console.log(`\nsin verificar: ${report.unverified.map((u) => u.said).join(' | ')}`);
  if (report.to_check.length) console.log(`\nrevisá esto: ${report.to_check.map((u) => `${u.said} → ${u.right}`).join(' | ')}`);
  console.log(`\ndecí claro: ${report.terms.map((t) => `${t.heard} → ${t.say ?? '?'}`).join(' · ')}`);
  console.log(`\nrechazadas: ${reading.rejected.map((r) => `${r.heard}→${r.meant} (${r.reason})`).join(' · ') || 'ninguna'}`);
  if (!expectations) return;
  console.log(`\nChecks (${args.expect}):`);
  const checks = checkReport(report, expectations);
  for (const c of checks) console.log(`  ${c.ok ? 'ok  ' : 'FAIL'} ${c.label}`);
  writeFileSync(join(out, 'checks.json'), `${JSON.stringify(checks, null, 1)}\n`);
  process.exitCode = checks.every((c) => c.ok) ? 0 : 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
