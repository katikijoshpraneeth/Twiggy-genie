import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getDb } from '@/db';
import { profiles, users } from '@/db/schema';
import { getSessionUserId } from '@/lib/auth/session';

export async function GET() {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const db = getDb();
  const [userRows, profileRows] = await Promise.all([
    db
      .select({ id: users.id, email: users.email, name: users.name })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1),
    db.select().from(profiles).where(eq(profiles.userId, userId)).limit(1),
  ]);

  const user = userRows[0];
  const profile = profileRows[0];
  if (!user || !profile) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  return NextResponse.json({
    user,
    profile: {
      city: profile.city,
      address: profile.address,
      lat: profile.lat,
      lng: profile.lng,
      diet: profile.diet,
      allergens: profile.allergens,
      default_budget_rupees: profile.defaultBudgetRupees,
    },
  });
}
