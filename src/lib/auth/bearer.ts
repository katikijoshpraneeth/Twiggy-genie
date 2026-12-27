import crypto from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { getDb } from '@/db';
import { mcpTokens } from '@/db/schema';
import { generateMcpToken, sha256Hex } from '@/lib/commerce/safety';

export interface CreatedMcpToken {
  id: string;
  label: string;
  token: string;
  prefix: string;
  createdAt: Date;
}

export async function createMcpTokenForUser(
  userId: string,
  label = 'Default MCP token'
): Promise<CreatedMcpToken> {
  const db = getDb();
  const rawToken = generateMcpToken();
  const tokenHash = sha256Hex(rawToken);
  const prefix = rawToken.slice(0, 10);
  const id = `tok_${crypto.randomUUID()}`;
  const createdAt = new Date();

  await db.insert(mcpTokens).values({
    id,
    userId,
    label: label.slice(0, 60),
    tokenHash,
    tokenPrefix: prefix,
    createdAt,
  });

  return { id, label, token: rawToken, prefix, createdAt };
}

export async function revokeMcpTokenById(tokenId: string): Promise<void> {
  try {
    const db = getDb();
    await db
      .update(mcpTokens)
      .set({ revokedAt: new Date() })
      .where(eq(mcpTokens.id, tokenId));
  } catch {
    // Best-effort cleanup
  }
}

/**
 * Extracts and verifies `Authorization: Bearer <token>` against hashed mcp_tokens.
 * Returns the verified userId, or null if missing/invalid/revoked.
 */
export async function verifyBearerFromRequest(req: Request): Promise<string | null> {
  const authHeader = req.headers.get('authorization');
  if (!authHeader) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
  if (!match || !match[1]) return null;
  return verifyRawMcpToken(match[1]);
}

export async function verifyRawMcpToken(rawToken: string): Promise<string | null> {
  const tokenHash = sha256Hex(rawToken.trim());
  const db = getDb();
  const rows = await db
    .select({ id: mcpTokens.id, userId: mcpTokens.userId })
    .from(mcpTokens)
    .where(and(eq(mcpTokens.tokenHash, tokenHash), isNull(mcpTokens.revokedAt)))
    .limit(1);

  const found = rows[0];
  if (!found) return null;

  // Best-effort lastUsedAt update (do not block auth)
  void db
    .update(mcpTokens)
    .set({ lastUsedAt: new Date() })
    .where(eq(mcpTokens.id, found.id))
    .catch(() => {});

  return found.userId;
}
