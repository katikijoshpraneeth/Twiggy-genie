import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import { profiles } from '@/db/schema';
import { getSessionUserId } from '@/lib/auth/session';
import { getCityCentre } from '@/lib/commerce/geo';
import { AllergenSchema, DietSchema } from '@/lib/commerce/types';

const UpdateProfileSchema = z.object({
  city: z.string().min(2).max(40).optional(),
  address: z.string().min(3).max(200).optional(),
  diet: DietSchema.optional(),
  allergens: z.array(AllergenSchema).optional(),
  default_budget_rupees: z.number().int().min(50).max(50000).optional(),
});

export async function PATCH(req: Request) {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const parsed = UpdateProfileSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid profile update.', details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const db = getDb();
  const updates: Partial<typeof profiles.$inferInsert> = { updatedAt: new Date() };

  if (parsed.data.city) {
    const centre = getCityCentre(parsed.data.city);
    updates.city = centre.city;
    updates.lat = centre.lat;
    updates.lng = centre.lng;
  }
  if (parsed.data.address) updates.address = parsed.data.address.trim();
  if (parsed.data.diet) updates.diet = parsed.data.diet;
  if (parsed.data.allergens) updates.allergens = Array.from(new Set(parsed.data.allergens));
  if (parsed.data.default_budget_rupees !== undefined) {
    updates.defaultBudgetRupees = parsed.data.default_budget_rupees;
  }

  const [updated] = await db
    .update(profiles)
    .set(updates)
    .where(eq(profiles.userId, userId))
    .returning();

  if (!updated) {
    return NextResponse.json({ error: 'Profile not found.' }, { status: 404 });
  }

  return NextResponse.json({
    city: updated.city,
    address: updated.address,
    diet: updated.diet,
    allergens: updated.allergens,
    default_budget_rupees: updated.defaultBudgetRupees,
  });
}
