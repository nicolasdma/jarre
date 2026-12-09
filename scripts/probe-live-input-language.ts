#!/usr/bin/env tsx
/**
 * Does a language hint keep gemini-3.8-live's input transcription in English
 * when a Spanish speaker answers in English?
 *
 * The case (production session 9a4af344, 2026-12-09): an English mock call
 * where three of the candidate's lines came back in another language ("¿Qué?",
 * "É, não, não", "É, isso.") and a 37 s answer was transcribed as two
 * Portuguese words. The session ran with `inputAudioTranscription: {}`, which
 * is automatic language detection (ai.google.dev/api/live#AudioTranscriptionConfig).
 *
 * The probe plays the same shape as microphone audio (16 kHz PCM, 100 ms
 * chunks, real time): a short "Eh, no, no. ..." line and then a long answer,
 * both English text read by a Spanish voice of macOS `say` (English with
 * Spanish phonetics: heavier than a real speaker, on purpose).
 *
 *   npx tsx scripts/probe-live-input-language.ts [auto,hint,token] [reps] [--label run1]
 *
 * Arms:
 * - `auto`:  inputAudioTranscription {} (what production ran).
 * - `hint`:  the setup of `liveLanguageSetup('en')` (src/lib/voice/live-language.ts), API key.
 * - `token`: the same through an ephemeral token minted like /api/voice/token
 *            does (the production path: v1alpha, locked fields).
 *
 * Needs macOS `say` and ffmpeg. Paid, small: one Live session of about a
 * minute per arm and rep. Output: docs/research/voice-probe/input-language-<label>.json.
 */

import { config as loadEnv } from 'dotenv';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { GoogleGenAI, Modality, type LiveServerMessage } from '@google/genai';
import { TURN_TAKING, DEFAULT_VOICE_LIVE_MODEL } from '../src/lib/voice/live-models';
import { buildVoiceTokenConfig } from '../src/lib/voice/live-token';
import { liveLanguageSetup } from '../src/lib/voice/live-language';
import { foreignLanguageOf } from '../src/lib/voice/transcript-language';

loadEnv({ path: '.env.local' });

const RATE = 16000;
const CHUNK = RATE / 10;
const dir = mkdtempSync(join(tmpdir(), 'input-language-'));
const VOICE = process.env.PROBE_SAY_VOICE ?? 'Paulina';

function speech(text: string, name: string): Int16Array {
  const aiff = join(dir, `${name}.aiff`);
  const raw = join(dir, `${name}.raw`);
  execFileSync('say', ['-v', VOICE, '-o', aiff, text]);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', aiff, '-ac', '1', '-ar', String(RATE), '-f', 's16le', raw]);
  const buf = readFileSync(raw);
  return new Int16Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
}

/** Low noise floor: digital silence is not what a microphone sends. */
function silence(seconds: number): Int16Array {
  const out = new Int16Array(Math.round(seconds * RATE));
  for (let i = 0; i < out.length; i++) out[i] = Math.round((Math.random() - 0.5) * 60);
  return out;
}

const SHORT = "Eh, no, no. Thanks for clarifying that and I'm ready to start.";
const LONG = [
  'Eh, so, yes. I keep the instructions file short, because every session and every sub agent loads it first.',
  'The project file works like an index, and the rules live in separate files that load only for the path they govern.',
  'Every rule comes from a real agent mistake. And I verify on a clean checkout of what was committed.',
  'The agents never push and never spend money without asking me first.',
].join(' ');

type Arm = 'auto' | 'hint' | 'token';

interface Line {
  said: string;
  speechSeconds: number;
  firstFragmentAt: number | null;
  heard: string;
  languageCodes: string[];
  drift: string | null;
  answered: string;
}

async function trial(arm: Arm, short: Int16Array, long: Int16Array) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY missing in .env.local');
  const language = arm === 'auto' ? { inputAudioTranscription: {}, outputAudioTranscription: {} } : liveLanguageSetup('en');
  let ai = new GoogleGenAI({ apiKey });
  if (arm === 'token') {
    const minter = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: 'v1alpha' } });
    const token = await minter.authTokens.create({ config: buildVoiceTokenConfig(DEFAULT_VOICE_LIVE_MODEL, Date.now(), 'Charon', 'en') });
    if (!token.name) throw new Error('No token');
    ai = new GoogleGenAI({ apiKey: token.name, httpOptions: { apiVersion: 'v1alpha' } });
  }

  let current: { start: number; fragments: { t: number; text: string }[]; codes: Set<string>; said: string } | null = null;
  let turns = 0;
  let playUntil = 0;
  let closed = '';
  let setupOk = false;
  const session = await ai.live.connect({
    model: DEFAULT_VOICE_LIVE_MODEL,
    config: {
      responseModalities: [Modality.AUDIO],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Charon' } } },
      systemInstruction: {
        parts: [{ text: 'You are Alan, a senior engineer running a thirty minute interview call about how the candidate works with AI coding agents. One or two short spoken sentences per turn. RESPOND IN ENGLISH.' }],
      },
      inputAudioTranscription: language.inputAudioTranscription,
      outputAudioTranscription: language.outputAudioTranscription,
      realtimeInputConfig: TURN_TAKING.patient,
    },
    callbacks: {
      onmessage: (m: LiveServerMessage) => {
        if ((m as unknown as Record<string, unknown>).setupComplete) setupOk = true;
        const input = m.serverContent?.inputTranscription as { text?: string; languageCode?: string } | undefined;
        if (input && current) {
          if (input.text) current.fragments.push({ t: Math.round((Date.now() - current.start) / 100) / 10, text: input.text });
          if (input.languageCode) current.codes.add(input.languageCode);
        }
        if (m.serverContent?.outputTranscription?.text && current) current.said += m.serverContent.outputTranscription.text;
        for (const part of m.serverContent?.modelTurn?.parts ?? []) {
          if (!part.inlineData?.data) continue;
          const seconds = Buffer.from(part.inlineData.data, 'base64').length / 2 / 24000;
          playUntil = Math.max(Date.now(), playUntil) + seconds * 1000;
        }
        if (m.serverContent?.turnComplete) turns += 1;
      },
      onclose: (e: { code?: number; reason?: string }) => {
        closed = `code=${e.code ?? '?'} ${e.reason ?? ''}`.trim();
      },
      onerror: () => {},
    },
  });

  const stream = async (pcm: Int16Array) => {
    for (let i = 0; i < pcm.length && !closed; i += CHUNK) {
      const s = pcm.subarray(i, i + CHUNK);
      session.sendRealtimeInput({ audio: { mimeType: `audio/pcm;rate=${RATE}`, data: Buffer.from(s.buffer, s.byteOffset, s.byteLength).toString('base64') } });
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  /** Room noise until the interviewer has answered and stopped, or `maxSeconds`. */
  const listen = async (maxSeconds: number) => {
    const before = turns;
    const until = Date.now() + maxSeconds * 1000;
    while (Date.now() < until && !closed) {
      await stream(silence(0.5));
      if (turns > before && Date.now() > playUntil + 800) return;
    }
  };
  const say = async (text: string, pcm: Int16Array): Promise<Line> => {
    current = { start: Date.now(), fragments: [], codes: new Set(), said: '' };
    const mine = current;
    await stream(pcm);
    const speechSeconds = Math.round((Date.now() - mine.start) / 100) / 10;
    await listen(25);
    const heard = mine.fragments.map((f) => f.text).join('').replace(/\s+/g, ' ').trim();
    return {
      said: text,
      speechSeconds,
      firstFragmentAt: mine.fragments[0]?.t ?? null,
      heard,
      languageCodes: [...mine.codes],
      drift: foreignLanguageOf(heard, 'en'),
      answered: mine.said.trim().slice(0, 200),
    };
  };

  session.sendClientContent({
    turns: [{ role: 'user', parts: [{ text: 'The call just connected. Greet the candidate, say the call takes thirty minutes and ask if they have any questions about the format.' }] }],
    turnComplete: true,
  });
  await listen(30);
  const lines = [await say(SHORT, short), await say(LONG, long)];
  session.close();
  return { arm, setupOk, closed, lines };
}

async function main() {
  const args = process.argv.slice(2);
  const labelAt = args.indexOf('--label');
  const label = labelAt >= 0 ? args[labelAt + 1] : new Date().toISOString().slice(0, 10);
  const positional = args.filter((a, i) => !a.startsWith('--') && i !== labelAt + 1);
  const arms = (positional[0] ?? 'auto,hint,token').split(',') as Arm[];
  const reps = Number(positional[1] ?? 1);

  const short = speech(SHORT, 'short');
  const long = speech(LONG, 'long');
  const results = [];
  for (let rep = 0; rep < reps; rep++) {
    for (const arm of arms) {
      const r = await trial(arm, short, long).catch((err: unknown) => ({ arm, error: err instanceof Error ? err.message.slice(0, 300) : String(err) }));
      results.push(r);
      console.log(JSON.stringify(r, null, 2));
    }
  }
  const out = resolve('docs/research/voice-probe');
  mkdirSync(out, { recursive: true });
  const file = join(out, `input-language-${label}.json`);
  writeFileSync(file, JSON.stringify({ model: DEFAULT_VOICE_LIVE_MODEL, voice: VOICE, date: new Date().toISOString(), results }, null, 2));
  console.log(`saved ${file}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
