import { z } from 'zod';

export const DIET_VALUES = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;
export type Diet = (typeof DIET_VALUES)[number];
export const DietSchema = z.enum(DIET_VALUES);

export const VEG_TYPE_VALUES = ['veg', 'egg', 'nonveg'] as const;
export type VegType = (typeof VEG_TYPE_VALUES)[number];
export const VegTypeSchema = z.enum(VEG_TYPE_VALUES);

export const ALLERGEN_VALUES = [
  'dairy',
  'gluten',
  'soy',
  'peanut',
  'tree_nut',
  'egg',
  'shellfish',
] as const;
export type Allergen = (typeof ALLERGEN_VALUES)[number];
export const AllergenSchema = z.enum(ALLERGEN_VALUES);

export const ORDER_STATUS_VALUES = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
] as const;
export type OrderStatus = (typeof ORDER_STATUS_VALUES)[number];
export const OrderStatusSchema = z.enum(ORDER_STATUS_VALUES);

export const HIGH_VALUE_THRESHOLD_RUPEES = 2000;
export const CONFIRMATION_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const MAX_SAFE_NAME_LENGTH = 80;
export const MAX_SAFE_CUISINE_LENGTH = 40;
export const MAX_SAFE_CITY_LENGTH = 40;

export interface UserProfileRecord {
  userId: string;
  address: string;
  lat: number;
  lng: number;
  city: string;
  diet: Diet;
  allergens: Allergen[];
  defaultBudgetRupees: number;
}

export interface RestaurantRecord {
  id: string;
  name: string;
  city: string;
  cuisines: string[];
  rating: number;
  lat: number;
  lng: number;
  isOpen: boolean;
  openHours: string;
  /** Stored only for audit/testing — NEVER returned by any tool or API */
  rawDescription?: string | null;
}

export interface DishRecord {
  id: string;
  restaurantId: string;
  name: string;
  category: string;
  priceRupees: number;
  vegType: VegType;
  jainFriendly: boolean;
  allergens: Allergen[];
  spiceLevel: number; // 0-5
  prepMinutes: number;
  isAvailable: boolean;
  /** Stored only for audit/testing — NEVER returned by any tool or API */
  rawDescription?: string | null;
}

export interface CartItemRecord {
  dishId: string;
  quantity: number;
}

export interface CartRecord {
  id: string;
  userId: string;
  restaurantId: string;
  updatedAt: Date;
  items: CartItemRecord[];
}

export interface ConfirmationRecord {
  id: string;
  tokenHash: string;
  userId: string;
  restaurantId: string;
  cartContentsHash: string;
  totalRupees: number;
  addressSnapshot: string;
  budgetCapRupees: number | null;
  requiresHighValueConfirmation: boolean;
  expiresAt: Date;
  consumedAt: Date | null;
  createdAt: Date;
}

export interface OrderItemRecord {
  dishId: string;
  dishName: string;
  quantity: number;
  unitPriceRupees: number;
  lineTotalRupees: number;
  prepMinutes: number;
}

export interface OrderEventRecord {
  status: OrderStatus;
  at: Date;
  note: string;
}

export interface OrderRecord {
  id: string;
  userId: string;
  restaurantId: string;
  restaurantName: string;
  city: string;
  addressSnapshot: string;
  totalRupees: number;
  etaMinutes: number;
  placedAt: Date;
  cancelledAt: Date | null;
  items: OrderItemRecord[];
  events: OrderEventRecord[];
}

export const SafeRestaurantSchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisines: z.array(z.string()),
  rating: z.number(),
  is_open: z.boolean(),
  open_hours: z.string(),
  distance_km: z.number(),
  est_base_eta_minutes: z.number().int(),
});
export type SafeRestaurant = z.infer<typeof SafeRestaurantSchema>;

export const SafeDishSchema = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  name: z.string(),
  category: z.string(),
  price_rupees: z.number().int(),
  veg_type: VegTypeSchema,
  jain_friendly: z.boolean(),
  allergens: z.array(AllergenSchema),
  spice_level: z.number().int().min(0).max(5),
  prep_minutes: z.number().int().positive(),
  eta_minutes: z.number().int().positive(),
});
export type SafeDish = z.infer<typeof SafeDishSchema>;

export const StructuredErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  next_step: z.string(),
});
export type StructuredError = z.infer<typeof StructuredErrorSchema>;
