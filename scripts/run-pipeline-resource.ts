#!/usr/bin/env tsx
import { config as loadEnv } from 'dotenv';
import { randomUUID } from 'node:crypto';
import { dataForService } from '../src/data';
import { startPipeline } from '../src/lib/pipeline/orchestrator';

// Match Next.js local development behavior: .env.local overrides .env.
loadEnv({ path: '.env' });
loadEnv({ path: '.env.local', override: true });

type Args = {
  sourceId: string;
  targetId: string;
  url?: string;
  title?: string;
  userId?: string;
  language?: string;
};

function parseArgs(argv: string[]): Args {
  const args: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (!key.startsWith('--')) continue;
    const value = argv[i + 1];
    if (!value || value.startsWith('--')) continue;
    args[key.slice(2)] = value;
    i += 1;
  }

  return {
    sourceId: args['source-id'] || 'kz2h-makemore-bigram',
    targetId: args['target-id'] || 'kz2h-makemore-bigram',
    url: args.url,
    title: args.title,
    userId: args['user-id'],
    language: args.language,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const data = dataForService();

  const { resource: source, latest_user_id: latestUserId } = await data.pipeline.scriptSource(args.sourceId);
  if (!source) throw new Error(`Source resource not found: ${args.sourceId}`);

  const effectiveUrl = args.url || source.url;
  if (!effectiveUrl) {
    throw new Error(`No URL available. Source "${args.sourceId}" has no URL and --url was not provided.`);
  }

  // Without --user-id: the source's author, else the most recently active profile.
  const effectiveUserId = args.userId || source.created_by || latestUserId;
  if (!effectiveUserId) {
    throw new Error('Could not infer user id. Pass --user-id explicitly.');
  }

  let effectiveLanguage = args.language || source.language || null;
  if (!effectiveLanguage) {
    const profile = await data.account.profileOf(effectiveUserId);
    effectiveLanguage = profile?.language || 'es';
  }

  const effectiveTitle = args.title || `${source.title} (University/Technical)`;
  const phase = source.phase || '2';
  const sortOrder = typeof source.sort_order === 'number' ? source.sort_order + 1 : 999;

  await data.pipeline.upsertTargetResource({
    id: args.targetId,
    title: effectiveTitle,
    url: effectiveUrl,
    type: source.type || 'lecture',
    phase,
    sort_order: sortOrder,
    estimated_hours: source.estimated_hours ?? null,
    author: source.author ?? null,
    description: source.description ?? null,
    created_by: effectiveUserId,
    language: source.language || effectiveLanguage,
  });

  const jobId = randomUUID();
  console.log(`Starting pipeline job ${jobId}`);
  console.log(`Source: ${args.sourceId}`);
  console.log(`Target: ${args.targetId}`);
  console.log(`URL: ${effectiveUrl}`);
  console.log(`Language: ${effectiveLanguage}`);

  await startPipeline(data, {
    jobId,
    userId: effectiveUserId,
    url: effectiveUrl,
    title: effectiveTitle,
    targetResourceId: args.targetId,
    targetLanguage: effectiveLanguage,
  });

  let lastStage = '';
  let lastCompleted = -1;
  const startedAt = Date.now();
  const timeoutMs = 45 * 60 * 1000;

  while (true) {
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error(`Timed out waiting for pipeline job ${jobId}`);
    }

    const job = await data.pipeline.jobOf(jobId);
    if (!job) throw new Error(`Pipeline job not found: ${jobId}`);

    const stage = job.current_stage || 'queued';
    if (stage !== lastStage || job.stages_completed !== lastCompleted) {
      console.log(`[${job.status}] ${stage} (${job.stages_completed}/${job.total_stages})`);
      lastStage = stage;
      lastCompleted = job.stages_completed ?? 0;
    }

    if (job.status === 'completed') {
      console.log(`Pipeline completed. Resource: ${job.resource_id || args.targetId}`);
      return;
    }
    if (job.status === 'failed') {
      throw new Error(`Pipeline failed at ${stage}: ${job.error || 'unknown error'}`);
    }

    await sleep(5000);
  }
}

main().catch((err) => {
  console.error((err as Error).message);
  process.exit(1);
});
