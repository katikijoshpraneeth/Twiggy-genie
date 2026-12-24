import { and, desc, eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import { mcpTokens } from '@/db/schema';
import { createMcpTokenForUser } from '@/lib/auth/bearer';
import { getSessionUserId } from '@/lib/auth/session';

const CreateTokenSchema = z.object({
  label: z.string().min(1).max(60).optional(),
});

export async function GET() {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const db = getDb();
  const rows = await db
    .select({
      id: mcpTokens.id,
      label: mcpTokens.label,
      prefix: mcpTokens.tokenPrefix,
      revoked_at: mcpTokens.revokedAt,
      last_used_at: mcpTokens.lastUsedAt,
      created_at: mcpTokens.createdAt,
    })
    .from(mcpTokens)
    .where(eq(mcpTokens.userId, userId))
    .orderBy(desc(mcpTokens.createdAt));

  return NextResponse.json({ tokens: rows });
}

export async function POST(req: Request) {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let label = 'MCP Token';
  try {
    const body = (await req.json()) as unknown;
    const parsed = CreateTokenSchema.safeParse(body);
    if (parsed.success && parsed.data.label) label = parsed.data.label;
  } catch {
    // Allow empty body
  }

  const created = await createMcpTokenForUser(userId, label);
  return NextResponse.json(
    {
      id: created.id,
      label: created.label,
      prefix: created.prefix,
      token: created.token, // Shown once only
      created_at: created.createdAt.toISOString(),
    },
    { status: 201 }
  );
}

export async function DELETE(req: Request) {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const id = searchParams.get('id');
  if (!id) {
    return NextResponse.json({ error: 'Missing token id.' }, { status: 400 });
  }

  const db = getDb();
  await db
    .update(mcpTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(mcpTokens.id, id), eq(mcpTokens.userId, userId)));

  return NextResponse.json({ ok: true });
}
