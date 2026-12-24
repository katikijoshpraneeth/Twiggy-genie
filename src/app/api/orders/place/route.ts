import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionUserId } from '@/lib/auth/session';
import { isCommerceError, toErrorPayload } from '@/lib/commerce/errors';
import { getCommerceService } from '@/lib/commerce/runtime';

const PlaceSchema = z.object({
  confirmation_id: z.string().min(1),
  confirm_high_value: z.boolean().optional(),
  budget_rupees: z.number().int().positive().optional(),
  extra_exclude_allergens: z.array(z.string()).optional(),
});

export async function POST(req: Request) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = PlaceSchema.parse(await req.json());
    const order = await getCommerceService().placeOrder(userId, {
      confirmationId: body.confirmation_id,
      confirmHighValue: body.confirm_high_value,
      budgetRupees: body.budget_rupees,
      extraExcludeAllergens: body.extra_exclude_allergens,
    });
    return NextResponse.json(order, { status: 201 });
  } catch (err) {
    return NextResponse.json(toErrorPayload(err), {
      status: isCommerceError(err) ? err.httpStatus : 400,
    });
  }
}
