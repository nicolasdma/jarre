import { describe, expect, it } from 'vitest';
import {
  Stop,
  STEPS,
  childEnv,
  deploymentNameOf,
  describeDeployKey,
  missingSecrets,
  parseArgs,
  parseEnvNames,
  plainConvexEnv,
  redactor,
  requiredSecrets,
  vercelChanges,
} from './cutover.mjs';

const OWNER = '11111111-2222-3333-4444-555555555555';
const base = ['--owner-id', OWNER];

describe('cutover: arguments', () => {
  it('defaults to open mode, the production target and every step', () => {
    const o = parseArgs(base, {});
    expect(o).toMatchObject({ ownerId: OWNER, authMode: 'open', target: 'jarre:jarre:prod', siteUrl: 'https://jarre.vercel.app', prune: false, dryRun: false });
    expect(o.steps).toEqual(STEPS);
  });

  it('needs the owner, from the option or the environment, and it must be a uuid', () => {
    expect(() => parseArgs([], {})).toThrow(Stop);
    expect(() => parseArgs(['--owner-id', 'someone@example.com'], {})).toThrow(/owner-id/);
    expect(parseArgs([], { JARRE_OWNER_ID: OWNER.toUpperCase() }).ownerId).toBe(OWNER);
  });

  it('only ever targets a production deployment', () => {
    for (const target of ['jarre:jarre:dev', 'keen-giraffe-541', 'prod', 'jarre:jarre:dev/someone']) {
      expect(() => parseArgs([...base, '--target', target], {})).toThrow(/production/);
    }
  });

  it('refuses a site URL that is not an https origin', () => {
    for (const url of ['http://jarre.vercel.app', 'https://jarre.vercel.app/library', 'jarre.vercel.app']) {
      expect(() => parseArgs([...base, '--site-url', url], {})).toThrow(Stop);
    }
    expect(parseArgs([...base, '--site-url', 'https://jarre.vercel.app/'], {}).siteUrl).toBe('https://jarre.vercel.app');
  });

  it('selects steps with --from and --only, and refuses unknown ones and options', () => {
    expect(parseArgs([...base, '--from', 'import'], {}).steps).toEqual(['import', 'verify', 'vercel']);
    expect(parseArgs([...base, '--only', 'verify'], {}).steps).toEqual(['verify']);
    expect(() => parseArgs([...base, '--only', 'rollback'], {})).toThrow(/unknown step/);
    expect(() => parseArgs([...base, '--from', 'env', '--only', 'env'], {})).toThrow(Stop);
    expect(() => parseArgs([...base, '--force'], {})).toThrow(/unknown option/);
    expect(() => parseArgs([...base, '--auth-mode', 'closed'], {})).toThrow(Stop);
  });
});

describe('cutover: the target', () => {
  it('reads the deployment name from its URL and refuses anything else', () => {
    expect(deploymentNameOf('https://happy-otter-123.convex.cloud\n')).toBe('happy-otter-123');
    expect(() => deploymentNameOf('http://127.0.0.1:3210')).toThrow(Stop);
    expect(() => deploymentNameOf('https://evil.example.com/x.convex.cloud')).toThrow(Stop);
  });

  it('never accepts the landing\'s deployment', () => {
    expect(() => deploymentNameOf('https://accurate-dove-622.convex.cloud')).toThrow(/refused/);
  });

  it('describes a deploy key without its secret half', () => {
    expect(describeDeployKey('prod:happy-otter-123|abcDEF123')).toEqual({ type: 'prod', name: 'happy-otter-123' });
    expect(describeDeployKey('dev:keen-giraffe-541|x')).toEqual({ type: 'dev', name: 'keen-giraffe-541' });
    expect(describeDeployKey('not a key')).toBeNull();
    expect(describeDeployKey(undefined)).toBeNull();
  });
});

describe('cutover: secrets', () => {
  it('scrubs every secret value from a line, longest first', () => {
    const scrub = redactor(['supersecretvalue', 'supersecretvalue-longer', undefined, 'short']);
    expect(scrub('key=supersecretvalue-longer and supersecretvalue and short')).toBe('key=[redacted] and [redacted] and short');
  });

  it('gives a child only the secrets it is named, and no stray deployment selector', () => {
    const env = childEnv({ PATH: '/bin', CONVEX_DEPLOY_KEY: 'k', SUPABASE_SECRET_KEY: 's', DEEPSEEK_API_KEY: 'd', CONVEX_DEPLOYMENT: 'dev:x', NEXT_PUBLIC_SUPABASE_URL: 'u' }, ['SUPABASE_SECRET_KEY']);
    expect(env).toEqual({ PATH: '/bin', SUPABASE_SECRET_KEY: 's', NEXT_PUBLIC_SUPABASE_URL: 'u' });
  });

  it('open mode needs the open secret in both places and no Google secret', () => {
    const need = requiredSecrets('open');
    expect(need.convex).toEqual(['JARRE_SERVICE_KEY', 'JARRE_OPEN_SIGNIN_SECRET']);
    expect(need.vercel).toEqual(['JARRE_SERVICE_KEY', 'VOICE_SESSION_TOKEN_SECRET', 'JARRE_OPEN_SIGNIN_SECRET']);
    expect(requiredSecrets('google').convex).toContain('AUTH_GOOGLE_CLIENT_SECRET');
    expect(requiredSecrets('google').vercel).not.toContain('JARRE_OPEN_SIGNIN_SECRET');
  });

  it('lists what is missing by name, and only for the steps that run', () => {
    const all = { authMode: 'open' as const, steps: STEPS, convexNames: ['JARRE_SERVICE_KEY'], vercelNames: ['JARRE_SERVICE_KEY', 'VOICE_SESSION_TOKEN_SECRET'], processEnv: { CONVEX_DEPLOY_KEY: 'prod:x|y' } };
    const missing = missingSecrets(all);
    expect(missing.map((m) => m.split(':')[0])).toEqual(['JARRE_OPEN_SIGNIN_SECRET', 'JARRE_OPEN_SIGNIN_SECRET', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SECRET_KEY']);
    expect(missing.join('\n')).not.toContain('prod:x|y');

    const ready = {
      ...all,
      convexNames: ['JARRE_SERVICE_KEY', 'JARRE_OPEN_SIGNIN_SECRET'],
      vercelNames: [...all.vercelNames, 'JARRE_OPEN_SIGNIN_SECRET'],
    };
    expect(missingSecrets({ ...ready, steps: ['verify', 'vercel'] })).toEqual([]);
    expect(missingSecrets({ ...ready, steps: ['verify'], processEnv: {} })).toHaveLength(1);
    // Vercel not checked: its secrets are not reported either way.
    expect(missingSecrets({ ...all, vercelNames: null, steps: ['vercel'] })).toHaveLength(1);
  });

  it('reads variable names from the CLIs\' listings, never a value', () => {
    expect(parseEnvNames('JARRE_SERVICE_KEY\nSITE_URL\n')).toEqual(['JARRE_SERVICE_KEY', 'SITE_URL']);
    const vercel = ['Vercel CLI 65.14.0', '> Environment Variables found for team/jarre', '', ' name                 value        environments   created', ' GEMINI_API_KEY       Encrypted    Production     20d ago', ' JARRE_SERVICE_KEY    Encrypted    Production     1d ago'].join('\n');
    expect(parseEnvNames(vercel)).toEqual(['GEMINI_API_KEY', 'JARRE_SERVICE_KEY']);
    expect(parseEnvNames('No environment variables set (on dev deployment x)')).toEqual([]);
  });
});

describe('cutover: what it sets and prints', () => {
  const options = { siteUrl: 'https://jarre.vercel.app', authMode: 'open' as const, ownerId: OWNER };

  it('sets the plain variables, and a Google placeholder only where none exists', () => {
    expect(plainConvexEnv(options, [])).toEqual({
      SITE_URL: 'https://jarre.vercel.app', JARRE_AUTH_MODE: 'open', JARRE_OWNER_ID: OWNER,
      AUTH_GOOGLE_CLIENT_ID: 'unused-in-open-mode', AUTH_GOOGLE_CLIENT_SECRET: 'unused-in-open-mode',
    });
    expect(Object.keys(plainConvexEnv(options, ['AUTH_GOOGLE_CLIENT_ID', 'AUTH_GOOGLE_CLIENT_SECRET']))).toEqual(['SITE_URL', 'JARRE_AUTH_MODE', 'JARRE_OWNER_ID']);
    expect(Object.keys(plainConvexEnv({ ...options, authMode: 'google' }, []))).toEqual(['SITE_URL', 'JARRE_AUTH_MODE', 'JARRE_OWNER_ID']);
  });

  it('never sets a secret among the plain variables', () => {
    const names = Object.keys(plainConvexEnv(options, []));
    for (const secret of ['JARRE_SERVICE_KEY', 'JARRE_OPEN_SIGNIN_SECRET', 'VOICE_SESSION_TOKEN_SECRET']) expect(names).not.toContain(secret);
  });

  it('prints the Vercel changes with names and the public URL only', () => {
    const text = vercelChanges({ prodUrl: 'https://happy-otter-123.convex.cloud', authMode: 'open', vercelNames: ['JARRE_SERVICE_KEY'] }).join('\n');
    expect(text).toContain('NEXT_PUBLIC_CONVEX_URL = https://happy-otter-123.convex.cloud');
    expect(text).toMatch(/JARRE_SERVICE_KEY\s+\[already set\]/);
    expect(text).toMatch(/VOICE_SESSION_TOKEN_SECRET\s+\[MISSING\]/);
    expect(text).toMatch(/JARRE_OPEN_SIGNIN_SECRET\s+\[MISSING\]/);
    expect(vercelChanges({ prodUrl: 'u', authMode: 'google', vercelNames: null }).join('\n')).not.toContain('JARRE_OPEN_SIGNIN_SECRET');
  });
});
