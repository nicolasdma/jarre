/**
 * Jarre - App Configuration
 *
 * Determines whether the app is running in self-hosted or managed mode.
 * Self-hosted is the default — no extra configuration needed.
 */

export type AppMode = 'self-hosted' | 'managed';

export const APP_MODE: AppMode =
  (process.env.NEXT_PUBLIC_APP_MODE as AppMode) || 'self-hosted';

export const IS_MANAGED = APP_MODE === 'managed';
export const IS_SELF_HOSTED = APP_MODE === 'self-hosted';

export type BillingProvider = 'stripe' | 'lemonsqueezy';

export const BILLING_PROVIDER: BillingProvider =
  (process.env.BILLING_PROVIDER as BillingProvider) || 'lemonsqueezy';

/**
 * The library's "Entrada Unificada" panel (paste a link or notes, the pipeline
 * places it in the curriculum; "Moldear currícula con Copilot"). Off by
 * default since 2026-12-09 (owner: hide it, keep it). NEXT_PUBLIC_UNIFIED_INTAKE=1
 * turns it back on at build time.
 */
export const UNIFIED_INTAKE_ENABLED = process.env.NEXT_PUBLIC_UNIFIED_INTAKE === '1';
