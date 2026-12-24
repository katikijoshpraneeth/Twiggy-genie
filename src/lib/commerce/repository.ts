import type {
  CartItemRecord,
  CartRecord,
  ConfirmationRecord,
  DishRecord,
  OrderEventRecord,
  OrderItemRecord,
  OrderRecord,
  RestaurantRecord,
  UserProfileRecord,
} from './types';

export interface SearchRestaurantQuery {
  city?: string;
  cuisine?: string;
  query?: string;
  minRating?: number;
}

export interface CreateConfirmationInput {
  tokenHash: string;
  userId: string;
  restaurantId: string;
  cartContentsHash: string;
  totalRupees: number;
  addressSnapshot: string;
  budgetCapRupees: number | null;
  requiresHighValueConfirmation: boolean;
  expiresAt: Date;
}

export interface AtomicPlaceOrderInput {
  confirmationId: string;
  userId: string;
  restaurantId: string;
  restaurantName: string;
  city: string;
  addressSnapshot: string;
  totalRupees: number;
  etaMinutes: number;
  placedAt: Date;
  items: OrderItemRecord[];
}

export interface CommerceRepository {
  getProfile(userId: string): Promise<UserProfileRecord | null>;
  listRestaurants(filter: { city?: string }): Promise<RestaurantRecord[]>;
  getRestaurantById(restaurantId: string): Promise<RestaurantRecord | null>;
  listDishesByRestaurantIds(restaurantIds: string[]): Promise<DishRecord[]>;
  getDishesByIds(dishIds: string[]): Promise<DishRecord[]>;
  getDishById(dishId: string): Promise<DishRecord | null>;

  getCart(userId: string): Promise<CartRecord | null>;
  replaceCart(
    userId: string,
    restaurantId: string,
    items: CartItemRecord[]
  ): Promise<CartRecord>;
  clearCart(userId: string): Promise<void>;

  createConfirmation(input: CreateConfirmationInput): Promise<ConfirmationRecord>;
  getConfirmationByTokenHash(tokenHash: string): Promise<ConfirmationRecord | null>;
  invalidateUserConfirmations(userId: string, now: Date): Promise<void>;

  /**
   * Atomically consumes the confirmation (single-use check: consumed_at IS NULL AND expires_at > now),
   * inserts the order + order_items + initial order_event, and clears the user's cart.
   * Returns null if confirmation was already consumed or expired concurrently.
   */
  atomicConsumeAndCreateOrder(
    input: AtomicPlaceOrderInput,
    now: Date
  ): Promise<OrderRecord | null>;

  getOrderByIdForUser(orderId: string, userId: string): Promise<OrderRecord | null>;
  listOrdersForUser(userId: string, limit?: number): Promise<OrderRecord[]>;
  cancelOrderForUser(
    orderId: string,
    userId: string,
    cancelledAt: Date,
    event: OrderEventRecord
  ): Promise<OrderRecord | null>;
}
