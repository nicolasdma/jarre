/**
 * The "pipeline" adapter: implements the port by calling the functions of
 * convex/pipeline.ts. Owned by front F (plan 5.3), which fills it.
 */

import type { PipelinePort } from '../ports/pipeline';
import type { AdapterContext } from './client';

export function pipelineAdapter(ctx: AdapterContext): PipelinePort {
  void ctx;
  return {};
}
