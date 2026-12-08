import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api/middleware';
import { FREE_VOICE_MINUTES } from '@/lib/constants';

/**
 * GET /api/billing/status: the plan and, on the free tier, the voice minutes
 * used this UTC month.
 *
 * Before the migration the minutes were read by `voice_sessions.created_at`,
 * a column that table never had: the read failed quietly and the minutes were
 * always 0. They are now this month's `voice_daily` seconds (by the day each
 * session started), which is what the monthly voice cap reads.
 */
export const GET = withAuth(async (_request, { data }) => {
  const usage = await data.usage.month();
  const status = usage.subscription_status;
  const isActive = status === 'active';

  return NextResponse.json({
    status,
    isActive,
    voiceMinutesUsed: isActive ? 0 : Math.round((usage.voice_seconds / 60) * 10) / 10, // 1 decimal
    voiceMinutesLimit: isActive ? Infinity : FREE_VOICE_MINUTES,
  });
});
