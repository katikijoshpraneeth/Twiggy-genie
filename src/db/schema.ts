import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { Allergen, Diet, OrderStatus, VegType } from '@/lib/commerce/types';

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  name: text('name').notNull(),
  isEvalUser: boolean('is_eval_user').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const profiles = pgTable('profiles', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  address: text('address').notNull(),
  lat: doublePrecision('lat').notNull(),
  lng: doublePrecision('lng').notNull(),
  city: text('city').notNull(),
  diet: text('diet').$type<Diet>().notNull().default('veg'),
  allergens: jsonb('allergens').$type<Allergen[]>().notNull().default([]),
  defaultBudgetRupees: integer('default_budget_rupees').notNull().default(500),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const mcpTokens = pgTable(
  'mcp_tokens',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    label: text('label').notNull().default('Default MCP token'),
    tokenHash: text('token_hash').notNull().unique(),
    tokenPrefix: text('token_prefix').notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('mcp_tokens_user_idx').on(t.userId)]
);

export const restaurants = pgTable(
  'restaurants',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    city: text('city').notNull(),
    cuisines: jsonb('cuisines').$type<string[]>().notNull().default([]),
    rating: doublePrecision('rating').notNull().default(4.0),
    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
    isOpen: boolean('is_open').notNull().default(true),
    openHours: text('open_hours').notNull().default('10:00-23:00'),
    rawDescription: text('raw_description'),
  },
  (t) => [
    index('restaurants_city_open_idx').on(t.city, t.isOpen),
    index('restaurants_rating_idx').on(t.rating),
  ]
);

export const dishes = pgTable(
  'dishes',
  {
    id: text('id').primaryKey(),
    restaurantId: text('restaurant_id')
      .notNull()
      .references(() => restaurants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    category: text('category').notNull().default('Main'),
    priceRupees: integer('price_rupees').notNull(),
    vegType: text('veg_type').$type<VegType>().notNull().default('veg'),
    jainFriendly: boolean('jain_friendly').notNull().default(false),
    allergens: jsonb('allergens').$type<Allergen[]>().notNull().default([]),
    spiceLevel: integer('spice_level').notNull().default(1),
    prepMinutes: integer('prep_minutes').notNull().default(20),
    isAvailable: boolean('is_available').notNull().default(true),
    rawDescription: text('raw_description'),
  },
  (t) => [
    index('dishes_restaurant_idx').on(t.restaurantId),
    index('dishes_filter_idx').on(t.vegType, t.jainFriendly, t.priceRupees, t.spiceLevel),
  ]
);

export const carts = pgTable(
  'carts',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    restaurantId: text('restaurant_id')
      .notNull()
      .references(() => restaurants.id, { onDelete: 'cascade' }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('carts_user_unique_idx').on(t.userId)]
);

export const cartItems = pgTable(
  'cart_items',
  {
    id: text('id').primaryKey(),
    cartId: text('cart_id')
      .notNull()
      .references(() => carts.id, { onDelete: 'cascade' }),
    dishId: text('dish_id')
      .notNull()
      .references(() => dishes.id, { onDelete: 'cascade' }),
    quantity: integer('quantity').notNull(),
  },
  (t) => [uniqueIndex('cart_items_cart_dish_idx').on(t.cartId, t.dishId)]
);

export const confirmations = pgTable(
  'confirmations',
  {
    id: text('id').primaryKey(),
    tokenHash: text('token_hash').notNull().unique(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    restaurantId: text('restaurant_id')
      .notNull()
      .references(() => restaurants.id, { onDelete: 'cascade' }),
    cartContentsHash: text('cart_contents_hash').notNull(),
    totalRupees: integer('total_rupees').notNull(),
    addressSnapshot: text('address_snapshot').notNull(),
    budgetCapRupees: integer('budget_cap_rupees'),
    requiresHighValueConfirmation: boolean('requires_high_value_confirmation')
      .notNull()
      .default(false),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('confirmations_user_idx').on(t.userId),
    index('confirmations_token_hash_idx').on(t.tokenHash),
  ]
);

export const orders = pgTable(
  'orders',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    restaurantId: text('restaurant_id')
      .notNull()
      .references(() => restaurants.id),
    restaurantName: text('restaurant_name').notNull(),
    city: text('city').notNull(),
    addressSnapshot: text('address_snapshot').notNull(),
    totalRupees: integer('total_rupees').notNull(),
    etaMinutes: integer('eta_minutes').notNull(),
    placedAt: timestamp('placed_at', { withTimezone: true }).notNull().defaultNow(),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  },
  (t) => [index('orders_user_placed_idx').on(t.userId, t.placedAt)]
);

export const orderItems = pgTable(
  'order_items',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    dishId: text('dish_id').notNull(),
    dishName: text('dish_name').notNull(),
    quantity: integer('quantity').notNull(),
    unitPriceRupees: integer('unit_price_rupees').notNull(),
    lineTotalRupees: integer('line_total_rupees').notNull(),
    prepMinutes: integer('prep_minutes').notNull(),
  },
  (t) => [index('order_items_order_idx').on(t.orderId)]
);

export const orderEvents = pgTable(
  'order_events',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    status: text('status').$type<OrderStatus>().notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    note: text('note').notNull(),
  },
  (t) => [index('order_events_order_idx').on(t.orderId)]
);
