import type { Metadata } from 'next';
import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { OrbPreview } from './orb-preview';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'AI orb preview (dev) — Jarre',
  robots: { index: false, follow: false },
};

/**
 * DEV ONLY: the voice conversation screen with the AI orb, fed by a synthetic
 * voice, the real mic or an audio file: every state without an AI call.
 * 404 unless `next dev`. Open http://localhost:3000/dev/orb-preview
 */
export default function OrbPreviewPage() {
  if (process.env.NODE_ENV !== 'development') notFound();
  return (
    <Suspense>
      <OrbPreview />
    </Suspense>
  );
}
