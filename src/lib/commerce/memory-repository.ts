import crypto from 'node:crypto';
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

/**
 * In-memory implementation of CommerceRepository for unit and adversarial tests.
 * Enforces the exact same single-use atomic confirmation semantics and user scoping.
 */
export class InMemoryCommerceRepository implements CommerceRepository {
  readonly profiles = new Map<string, UserProfileRecord>();
  readonly restaurants = new Map<string, RestaurantRecord>();
  readonly dishes = new Map<string, DishRecord>();
  readonly carts = new Map<string, CartRecord>();
  readonly confirmations = new Map<string, ConfirmationRecord>();
  readonly orders = new Map<string, OrderRecord>();

  seedRestaurants(list: RestaurantRecord[]): void {
    for (const r of list) this.restaurants.set(r.id, r);
  }

  seedDishes(list: DishRecord[]): void {
    for (const d of list) this.dishes.set(d.id, d);
  }

  seedProfile(profile: UserProfileRecord): void {
    this.profiles.set(profile.userId, profile);
  }

  async getProfile(userId: string): Promise<UserProfileRecord | null> {
    return this.profiles.get(userId) ?? null;
  }

  async listRestaurants(filter: { city?: string }): Promise<RestaurantRecord[]> {
    const all = Array.from(this.restaurants.values());
    if (!filter.city) return all;
    const target = filter.city.trim().toLowerCase();
    return all.filter((r) => r.city.trim().toLowerCase() === target);
  }

  async getRestaurantById(restaurantId: string): Promise<RestaurantRecord | null> {
    return this.restaurants.get(restaurantId) ?? null;
  }

  async listDishesByRestaurantIds(restaurantIds: string[]): Promise<DishRecord[]> {
    const set = new Set(restaurantIds);
    return Array.from(this.dishes.values()).filter((d) => set.has(d.restaurantId));
  }

  async getDishesByIds(dishIds: string[]): Promise<DishRecord[]> {
    const out: DishRecord[] = [];
    for (const id of dishIds) {
      const d = this.dishes.get(id);
      if (d) out.push(d);
    }
    return out;
  }

  async getDishById(dishId: string): Promise<DishRecord | null> {
    return this.dishes.get(dishId) ?? null;
  }

  async getCart(userId: string): Promise<CartRecord | null> {
    const cart = this.carts.get(userId);
    if (!cart) return null;
    return { ...cart, items: cart.items.map((i) => ({ ...i })) };
  }

  async replaceCart(
    userId: string,
    restaurantId: string,
    items: CartItemRecord[]
  ): Promise<CartRecord> {
    const existing = this.carts.get(userId);
    const updated: CartRecord = {
      id: existing?.id ?? `cart_${crypto.randomUUID()}`,
      userId,
      restaurantId,
      updatedAt: new Date(),
      items: items.map((i) => ({ ...i })),
    };
    this.carts.set(userId, updated);
    return { ...updated, items: updated.items.map((i) => ({ ...i })) };
  }

  async clearCart(userId: string): Promise<void> {
    this.carts.delete(userId);
  }

  async createConfirmation(input: CreateConfirmationInput): Promise<ConfirmationRecord> {
    const record: ConfirmationRecord = {
      id: `conf_${crypto.randomUUID()}`,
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
      createdAt: new Date(),
    };
    this.confirmations.set(record.id, record);
    return { ...record };
  }

  async getConfirmationByTokenHash(tokenHash: string): Promise<ConfirmationRecord | null> {
    for (const c of this.confirmations.values()) {
      if (c.tokenHash === tokenHash) return { ...c };
    }
    return null;
  }

  async invalidateUserConfirmations(userId: string, now: Date): Promise<void> {
    for (const c of this.confirmations.values()) {
      if (c.userId === userId && !c.consumedAt) {
        c.consumedAt = now;
      }
    }
  }

  async atomicConsumeAndCreateOrder(
    input: AtomicPlaceOrderInput,
    now: Date
  ): Promise<OrderRecord | null> {
    const confirmation = this.confirmations.get(input.confirmationId);
    if (
      !confirmation ||
      confirmation.userId !== input.userId ||
      confirmation.consumedAt !== null ||
      confirmation.expiresAt.getTime() <= now.getTime()
    ) {
      return null;
    }

    confirmation.consumedAt = now;

    const order: OrderRecord = {
      id: `ord_${crypto.randomUUID().slice(0, 8)}`,
      userId: input.userId,
      restaurantId: input.restaurantId,
      restaurantName: input.restaurantName,
      city: input.city,
      addressSnapshot: input.addressSnapshot,
      totalRupees: input.totalRupees,
      etaMinutes: input.etaMinutes,
      placedAt: input.placedAt,
      cancelledAt: null,
      items: input.items.map((i) => ({ ...i })),
      events: [{ status: 'PLACED', at: input.placedAt, note: 'Order placed with restaurant.' }],
    };
    this.orders.set(order.id, order);
    this.carts.delete(input.userId);
    return { ...order, items: [...order.items], events: [...order.events] };
  }

  async getOrderByIdForUser(orderId: string, userId: string): Promise<OrderRecord | null> {
    const order = this.orders.get(orderId);
    if (!order || order.userId !== userId) return null;
    return { ...order, items: [...order.items], events: [...order.events] };
  }

  async listOrdersForUser(userId: string, limit = 10): Promise<OrderRecord[]> {
    return Array.from(this.orders.values())
      .filter((o) => o.userId === userId)
      .sort((a, b) => b.placedAt.getTime() - a.placedAt.getTime())
      .slice(0, limit)
      .map((o) => ({ ...o, items: [...o.items], events: [...o.events] }));
  }

  async cancelOrderForUser(
    orderId: string,
    userId: string,
    cancelledAt: Date,
    event: OrderEventRecord
  ): Promise<OrderRecord | null> {
    const order = this.orders.get(orderId);
    if (!order || order.userId !== userId || order.cancelledAt) return null;
    order.cancelledAt = cancelledAt;
    order.events.push(event);
    return { ...order, items: [...order.items], events: [...order.events] };
  }
}
