import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import { profiles, users } from '@/db/schema';
import { createMcpTokenForUser } from '@/lib/auth/bearer';
import { checkRateLimit, getClientIp } from '@/lib/auth/rate-limit';
import { getCityCentre } from '@/lib/commerce/geo';
import { AllergenSchema, DietSchema } from '@/lib/commerce/types';

const EvalTokenSchema = z.object({
  diet: DietSchema.default('veg'),
  allergens: z.array(AllergenSchema).default([]),
  city: z.string().min(2).max(40).default('Bengaluru'),
  budget: z.number().int().min(50).max(50000).default(500),
  address: z.string().min(3).max(200).optional(),
});

export async function POST(req: Request) {
  const ip = getClientIp(req);
  const limit = checkRateLimit(`eval_token:${ip}`, 60, 60 * 1000); // 60/min per IP
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Rate limit exceeded. Try again shortly.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const parsed = EvalTokenSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid eval token request.', details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const centre = getCityCentre(parsed.data.city);
  const userId = `eval_${crypto.randomUUID()}`;
  const email = `${userId}@eval.twiggy.local`;
  const db = getDb();

  await db.transaction(async (tx) => {
    await tx.insert(users).values({
      id: userId,
      email,
      passwordHash: '!eval-user-no-password-login!',
      name: `Eval User (${centre.city})`,
      isEvalUser: true,
    });
    await tx.insert(profiles).values({
      userId,
      city: centre.city,
      address: parsed.data.address?.trim() || `${centre.city} City Centre`,
      lat: centre.lat,
      lng: centre.lng,
      diet: parsed.data.diet,
      allergens: Array.from(new Set(parsed.data.allergens)),
      defaultBudgetRupees: parsed.data.budget,
    });
  });

  const created = await createMcpTokenForUser(userId, 'Eval token');

  return NextResponse.json(
    {
      token: created.token,
      user_id: userId,
      city: centre.city,
      lat: centre.lat,
      lng: centre.lng,
      diet: parsed.data.diet,
      allergens: Array.from(new Set(parsed.data.allergens)),
      budget: parsed.data.budget,
    },
    { status: 201 }
  );
}
