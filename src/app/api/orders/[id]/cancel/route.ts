import { NextResponse } from 'next/server';
import { getSessionUserId } from '@/lib/auth/session';
import { isCommerceError, toErrorPayload } from '@/lib/commerce/errors';
import { getCommerceService } from '@/lib/commerce/runtime';

export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await context.params;
  try {
    const order = await getCommerceService().cancelOrder(userId, id);
    return NextResponse.json(order);
  } catch (err) {
    return NextResponse.json(toErrorPayload(err), {
      status: isCommerceError(err) ? err.httpStatus : 400,
    });
  }
}
