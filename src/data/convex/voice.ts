/**
 * The "voice" adapter: implements the port by calling the functions of
 * convex/voice.ts. Owned by front E (plan 5.3), which fills it.
 */

import type { VoicePort } from '../ports/voice';
import type { AdapterContext } from './client';

export function voiceAdapter(ctx: AdapterContext): VoicePort {
  void ctx;
  return {};
}
