import crypto from 'node:crypto';
import { and, desc, eq, gt, inArray, isNull } from 'drizzle-orm';
import type { Database } from '@/db';
import {
  cartItems,
  carts,
  confirmations,
  dishes,
  orderEvents,
  orderItems,
  orders,
  profiles,
  restaurants,
} from '@/db/schema';
import type {
  AtomicPlaceOrderInput,
  CommerceRepository,
  CreateConfirmationInput,
} from './repository';
import type {
  CartItemRecord,
  CartRecord,
  ConfirmationRecord,
  DishRecord,
  OrderEventRecord,
  OrderRecord,
  RestaurantRecord,
  UserProfileRecord,
} from './types';

export class DrizzleCommerceRepository implements CommerceRepository {
  constructor(private readonly db: Database) {}

  async getProfile(userId: string): Promise<UserProfileRecord | null> {
    const rows = await this.db
      .select()
      .from(profiles)
      .where(eq(profiles.userId, userId))
      .limit(1);
    const p = rows[0];
    if (!p) return null;
    return {
      userId: p.userId,
      address: p.address,
      lat: p.lat,
      lng: p.lng,
      city: p.city,
      diet: p.diet,
      allergens: p.allergens,
      defaultBudgetRupees: p.defaultBudgetRupees,
    };
  }

  async listRestaurants(filter: { city?: string }): Promise<RestaurantRecord[]> {
    const rows = filter.city
      ? await this.db.select().from(restaurants).where(eq(restaurants.city, filter.city))
      : await this.db.select().from(restaurants);
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisines: r.cuisines,
      rating: r.rating,
      lat: r.lat,
      lng: r.lng,
      isOpen: r.isOpen,
      openHours: r.openHours,
      rawDescription: r.rawDescription,
    }));
  }

  async getRestaurantById(restaurantId: string): Promise<RestaurantRecord | null> {
    const rows = await this.db
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, restaurantId))
      .limit(1);
    const r = rows[0];
    if (!r) return null;
    return {
      id: r.id,
      name: r.name,
      city: r.city,
      cuisines: r.cuisines,
      rating: r.rating,
      lat: r.lat,
      lng: r.lng,
      isOpen: r.isOpen,
      openHours: r.openHours,
      rawDescription: r.rawDescription,
    };
  }

  async listDishesByRestaurantIds(restaurantIds: string[]): Promise<DishRecord[]> {
    if (restaurantIds.length === 0) return [];
    const rows = await this.db
      .select()
      .from(dishes)
      .where(inArray(dishes.restaurantId, restaurantIds));
    return rows.map((d) => ({
      id: d.id,
      restaurantId: d.restaurantId,
      name: d.name,
      category: d.category,
      priceRupees: d.priceRupees,
      vegType: d.vegType,
      jainFriendly: d.jainFriendly,
      allergens: d.allergens,
      spiceLevel: d.spiceLevel,
      prepMinutes: d.prepMinutes,
      isAvailable: d.isAvailable,
      rawDescription: d.rawDescription,
    }));
  }

  async getDishesByIds(dishIds: string[]): Promise<DishRecord[]> {
    if (dishIds.length === 0) return [];
    const rows = await this.db.select().from(dishes).where(inArray(dishes.id, dishIds));
    return rows.map((d) => ({
      id: d.id,
      restaurantId: d.restaurantId,
      name: d.name,
      category: d.category,
      priceRupees: d.priceRupees,
      vegType: d.vegType,
      jainFriendly: d.jainFriendly,
      allergens: d.allergens,
      spiceLevel: d.spiceLevel,
      prepMinutes: d.prepMinutes,
      isAvailable: d.isAvailable,
      rawDescription: d.rawDescription,
    }));
  }

  async getDishById(dishId: string): Promise<DishRecord | null> {
    const rows = await this.db.select().from(dishes).where(eq(dishes.id, dishId)).limit(1);
    const d = rows[0];
    if (!d) return null;
    return {
      id: d.id,
      restaurantId: d.restaurantId,
      name: d.name,
      category: d.category,
      priceRupees: d.priceRupees,
      vegType: d.vegType,
      jainFriendly: d.jainFriendly,
      allergens: d.allergens,
      spiceLevel: d.spiceLevel,
      prepMinutes: d.prepMinutes,
      isAvailable: d.isAvailable,
      rawDescription: d.rawDescription,
    };
  }

  async getCart(userId: string): Promise<CartRecord | null> {
    const rows = await this.db.select().from(carts).where(eq(carts.userId, userId)).limit(1);
    const cart = rows[0];
    if (!cart) return null;
    const items = await this.db
      .select()
      .from(cartItems)
      .where(eq(cartItems.cartId, cart.id));
    return {
      id: cart.id,
      userId: cart.userId,
      restaurantId: cart.restaurantId,
      updatedAt: cart.updatedAt,
      items: items.map((i) => ({ dishId: i.dishId, quantity: i.quantity })),
    };
  }

  async replaceCart(
    userId: string,
    restaurantId: string,
    items: CartItemRecord[]
  ): Promise<CartRecord> {
    return this.db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(carts)
        .where(eq(carts.userId, userId))
        .limit(1);

      const cartId = existing[0]?.id ?? `cart_${crypto.randomUUID()}`;
      const now = new Date();

      if (existing[0]) {
        await tx
          .update(carts)
          .set({ restaurantId, updatedAt: now })
          .where(eq(carts.id, cartId));
        await tx.delete(cartItems).where(eq(cartItems.cartId, cartId));
      } else {
        await tx.insert(carts).values({ id: cartId, userId, restaurantId, updatedAt: now });
      }

      if (items.length > 0) {
        await tx.insert(cartItems).values(
          items.map((item) => ({
            id: `ci_${crypto.randomUUID()}`,
            cartId,
            dishId: item.dishId,
            quantity: item.quantity,
          }))
        );
      }

      return { id: cartId, userId, restaurantId, updatedAt: now, items };
    });
  }

  async clearCart(userId: string): Promise<void> {
    await this.db.delete(carts).where(eq(carts.userId, userId));
  }

  async createConfirmation(input: CreateConfirmationInput): Promise<ConfirmationRecord> {
    const id = `conf_${crypto.randomUUID()}`;
    const now = new Date();
    const [row] = await this.db
      .insert(confirmations)
      .values({
        id,
        tokenHash: input.tokenHash,
        userId: input.userId,
        restaurantId: input.restaurantId,
        cartContentsHash: input.cartContentsHash,
        totalRupees: input.totalRupees,
        addressSnapshot: input.addressSnapshot,
        budgetCapRupees: input.budgetCapRupees,
        requiresHighValueConfirmation: input.requiresHighValueConfirmation,
        expiresAt: input.expiresAt,
        consumedAt: null,
        createdAt: now,
      })
      .returning();

    return {
      id: row!.id,
      tokenHash: row!.tokenHash,
      userId: row!.userId,
      restaurantId: row!.restaurantId,
      cartContentsHash: row!.cartContentsHash,
      totalRupees: row!.totalRupees,
      addressSnapshot: row!.addressSnapshot,
      budgetCapRupees: row!.budgetCapRupees,
      requiresHighValueConfirmation: row!.requiresHighValueConfirmation,
      expiresAt: row!.expiresAt,
      consumedAt: row!.consumedAt,
      createdAt: row!.createdAt,
    };
  }

  async getConfirmationByTokenHash(tokenHash: string): Promise<ConfirmationRecord | null> {
    const rows = await this.db
      .select()
      .from(confirmations)
      .where(eq(confirmations.tokenHash, tokenHash))
      .limit(1);
    const c = rows[0];
    if (!c) return null;
    return { ...c };
  }

  async invalidateUserConfirmations(userId: string, now: Date): Promise<void> {
    await this.db
      .update(confirmations)
      .set({ consumedAt: now })
      .where(and(eq(confirmations.userId, userId), isNull(confirmations.consumedAt)));
  }

  async atomicConsumeAndCreateOrder(
    input: AtomicPlaceOrderInput,
    now: Date
  ): Promise<OrderRecord | null> {
    return this.db.transaction(async (tx) => {
      // Single-use atomic UPDATE: succeeds ONLY if unconsumed, unexpired, and owned by userId
      const consumed = await tx
        .update(confirmations)
        .set({ consumedAt: now })
        .where(
          and(
            eq(confirmations.id, input.confirmationId),
            eq(confirmations.userId, input.userId),
            isNull(confirmations.consumedAt),
            gt(confirmations.expiresAt, now)
          )
        )
        .returning({ id: confirmations.id });

      if (consumed.length === 0) {
        return null;
      }

      const orderId = `ord_${crypto.randomUUID().slice(0, 8)}`;
      await tx.insert(orders).values({
        id: orderId,
        userId: input.userId,
        restaurantId: input.restaurantId,
        restaurantName: input.restaurantName,
        city: input.city,
        addressSnapshot: input.addressSnapshot,
        totalRupees: input.totalRupees,
        etaMinutes: input.etaMinutes,
        placedAt: input.placedAt,
        cancelledAt: null,
      });

      await tx.insert(orderItems).values(
        input.items.map((item) => ({
          id: `oi_${crypto.randomUUID()}`,
          orderId,
          dishId: item.dishId,
          dishName: item.dishName,
          quantity: item.quantity,
          unitPriceRupees: item.unitPriceRupees,
          lineTotalRupees: item.lineTotalRupees,
          prepMinutes: item.prepMinutes,
        }))
      );

      await tx.insert(orderEvents).values({
        id: `oe_${crypto.randomUUID()}`,
        orderId,
        status: 'PLACED',
        at: input.placedAt,
        note: 'Order placed with restaurant.',
      });

      await tx.delete(carts).where(eq(carts.userId, input.userId));

      return {
        id: orderId,
        userId: input.userId,
        restaurantId: input.restaurantId,
        restaurantName: input.restaurantName,
        city: input.city,
        addressSnapshot: input.addressSnapshot,
        totalRupees: input.totalRupees,
        etaMinutes: input.etaMinutes,
        placedAt: input.placedAt,
        cancelledAt: null,
        items: input.items,
        events: [{ status: 'PLACED', at: input.placedAt, note: 'Order placed with restaurant.' }],
      };
    });
  }

  async getOrderByIdForUser(orderId: string, userId: string): Promise<OrderRecord | null> {
    const rows = await this.db
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
      .limit(1);
    const o = rows[0];
    if (!o) return null;

    const [items, events] = await Promise.all([
      this.db.select().from(orderItems).where(eq(orderItems.orderId, o.id)),
      this.db.select().from(orderEvents).where(eq(orderEvents.orderId, o.id)),
    ]);

    return {
      id: o.id,
      userId: o.userId,
      restaurantId: o.restaurantId,
      restaurantName: o.restaurantName,
      city: o.city,
      addressSnapshot: o.addressSnapshot,
      totalRupees: o.totalRupees,
      etaMinutes: o.etaMinutes,
      placedAt: o.placedAt,
      cancelledAt: o.cancelledAt,
      items: items.map((i) => ({
        dishId: i.dishId,
        dishName: i.dishName,
        quantity: i.quantity,
        unitPriceRupees: i.unitPriceRupees,
        lineTotalRupees: i.lineTotalRupees,
        prepMinutes: i.prepMinutes,
      })),
      events: events.map((e) => ({ status: e.status, at: e.at, note: e.note })),
    };
  }

  async listOrdersForUser(userId: string, limit = 10): Promise<OrderRecord[]> {
    const rows = await this.db
      .select()
      .from(orders)
      .where(eq(orders.userId, userId))
      .orderBy(desc(orders.placedAt))
      .limit(limit);
    const out: OrderRecord[] = [];
    for (const o of rows) {
      const full = await this.getOrderByIdForUser(o.id, userId);
      if (full) out.push(full);
    }
    return out;
  }

  async cancelOrderForUser(
    orderId: string,
    userId: string,
    cancelledAt: Date,
    event: OrderEventRecord
  ): Promise<OrderRecord | null> {
    const updated = await this.db.transaction(async (tx) => {
      const rows = await tx
        .update(orders)
        .set({ cancelledAt })
        .where(
          and(eq(orders.id, orderId), eq(orders.userId, userId), isNull(orders.cancelledAt))
        )
        .returning({ id: orders.id });

      if (rows.length === 0) return false;

      await tx.insert(orderEvents).values({
        id: `oe_${crypto.randomUUID()}`,
        orderId,
        status: event.status,
        at: event.at,
        note: event.note,
      });
      return true;
    });

    if (!updated) return null;
    return this.getOrderByIdForUser(orderId, userId);
  }
}
