import { sql } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getDb } from '@/db';

export const dynamic = 'force-dynamic';

export async function GET() {
  const provider = (process.env.LLM_PROVIDER ?? 'google').trim().toLowerCase();
  const hasLlmKey =
    provider === 'groq'
      ? Boolean(process.env.GROQ_API_KEY)
      : Boolean(process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.GROQ_API_KEY);

  try {
    const db = getDb();
    await db.execute(sql`select 1`);
    return NextResponse.json({
      status: 'ok',
      db: 'connected',
      llm_provider: provider,
      llm_configured: hasLlmKey,
      region: process.env.VERCEL_REGION ?? 'local',
      timestamp: new Date().toISOString(),
    });
  } catch {
    return NextResponse.json(
      {
        status: 'degraded',
        db: 'disconnected',
        llm_provider: provider,
        llm_configured: hasLlmKey,
        region: process.env.VERCEL_REGION ?? 'local',
        timestamp: new Date().toISOString(),
      },
      { status: 503 }
    );
  }
}
