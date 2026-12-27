import { NextResponse } from 'next/server';
import { getDb } from '@/db';
import { getSessionUserId } from '@/lib/auth/session';
import { DrizzleCommerceRepository } from '@/lib/commerce/drizzle-repository';
import { buildOrderTimeline, canCancelOrder, deriveOrderStatus } from '@/lib/commerce/lifecycle';
import { sanitizeText } from '@/lib/commerce/safety';
import { MAX_SAFE_NAME_LENGTH } from '@/lib/commerce/types';

export const dynamic = 'force-dynamic';

export async function GET() {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const repo = new DrizzleCommerceRepository(getDb());
    const orders = await repo.listOrdersForUser(userId, 20);
    const now = new Date();

    const formatted = orders.map((order) => {
      const status = deriveOrderStatus(order.placedAt, order.cancelledAt, now);
      const events = buildOrderTimeline(order.placedAt, order.cancelledAt, now);
      return {
        order_id: order.id,
        status,
        can_cancel: canCancelOrder(status),
        restaurant_id: order.restaurantId,
        restaurant_name: sanitizeText(order.restaurantName, MAX_SAFE_NAME_LENGTH),
        city: order.city,
        address_snapshot: sanitizeText(order.addressSnapshot, 200),
        total_rupees: order.totalRupees,
        eta_minutes: order.etaMinutes,
        placed_at: order.placedAt.toISOString(),
        items: order.items.map((i) => ({
          dish_id: i.dishId,
          name: sanitizeText(i.dishName, MAX_SAFE_NAME_LENGTH),
          quantity: i.quantity,
          unit_price_rupees: i.unitPriceRupees,
          line_total_rupees: i.lineTotalRupees,
        })),
        events: events.map((e) => ({
          status: e.status,
          at: e.at.toISOString(),
          note: e.note,
        })),
      };
    });

    return NextResponse.json({ orders: formatted });
  } catch {
    return NextResponse.json(
      { error: 'Unable to load orders.' },
      { status: 500 }
    );
  }
}
