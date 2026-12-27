import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import { profiles, users } from '@/db/schema';
import { hashPassword, setSessionCookie } from '@/lib/auth/session';
import { getCityCentre } from '@/lib/commerce/geo';
import { AllergenSchema, DietSchema } from '@/lib/commerce/types';

const SignupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128),
  name: z.string().min(1).max(80).default('Twiggy User'),
  city: z.string().min(2).max(40).default('Bengaluru'),
  address: z.string().min(3).max(200).optional(),
  diet: DietSchema.default('veg'),
  allergens: z.array(AllergenSchema).default([]),
  default_budget_rupees: z.number().int().min(50).max(50000).default(500),
});

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const parsed = SignupSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid signup details.', details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { email, password, name, city, address, diet, allergens, default_budget_rupees } =
    parsed.data;
  const normalizedEmail = email.trim().toLowerCase();
  const db = getDb();

  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, normalizedEmail))
    .limit(1);
  if (existing.length > 0) {
    return NextResponse.json(
      { error: 'An account with this email already exists.' },
      { status: 409 }
    );
  }

  const userId = `u_${crypto.randomUUID()}`;
  const passwordHash = await hashPassword(password);
  const centre = getCityCentre(city);

  await db.transaction(async (tx) => {
    await tx.insert(users).values({
      id: userId,
      email: normalizedEmail,
      passwordHash,
      name: name.trim(),
      isEvalUser: false,
    });
    await tx.insert(profiles).values({
      userId,
      city: centre.city,
      address: address?.trim() || `${centre.city} City Centre`,
      lat: centre.lat,
      lng: centre.lng,
      diet,
      allergens: Array.from(new Set(allergens)),
      defaultBudgetRupees: default_budget_rupees,
    });
  });

  await setSessionCookie(userId, req);
  return NextResponse.json({ user_id: userId, email: normalizedEmail, name }, { status: 201 });
}
