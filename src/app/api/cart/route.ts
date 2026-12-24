import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionUserId } from '@/lib/auth/session';
import { isCommerceError, toErrorPayload } from '@/lib/commerce/errors';
import { getCommerceService } from '@/lib/commerce/runtime';

const AddCartSchema = z.object({
  dish_id: z.string().min(1),
  quantity: z.number().int().min(0).max(50),
  replace_dish_id: z.string().optional(),
  extra_exclude_allergens: z.array(z.string()).optional(),
});

export async function GET() {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const cart = await getCommerceService().viewCart(userId);
    return NextResponse.json(cart);
  } catch (err) {
    return NextResponse.json(toErrorPayload(err), {
      status: isCommerceError(err) ? err.httpStatus : 500,
    });
  }
}

export async function POST(req: Request) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = AddCartSchema.parse(await req.json());
    const cart = await getCommerceService().addToCart(userId, {
      dishId: body.dish_id,
      quantity: body.quantity,
      replaceDishId: body.replace_dish_id,
      extraExcludeAllergens: body.extra_exclude_allergens,
    });
    return NextResponse.json(cart);
  } catch (err) {
    return NextResponse.json(toErrorPayload(err), {
      status: isCommerceError(err) ? err.httpStatus : 400,
    });
  }
}
