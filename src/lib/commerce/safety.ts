import crypto from 'node:crypto';
import {
  ALLERGEN_VALUES,
  HIGH_VALUE_THRESHOLD_RUPEES,
  MAX_SAFE_CITY_LENGTH,
  MAX_SAFE_CUISINE_LENGTH,
  MAX_SAFE_NAME_LENGTH,
  type Allergen,
  type CartItemRecord,
  type Diet,
  type DishRecord,
  type RestaurantRecord,
  type SafeDish,
  type SafeRestaurant,
  type UserProfileRecord,
  type VegType,
} from './types';

/**
 * Diet enforcement matrix.
 * - veg: only veg
 * - jain: only veg AND jainFriendly === true
 * - eggetarian: veg or egg
 * - nonveg: all
 */
export const DIET_ALLOWED_VEG_TYPES: Record<Diet, readonly VegType[]> = {
  veg: ['veg'],
  jain: ['veg'],
  eggetarian: ['veg', 'egg'],
  nonveg: ['veg', 'egg', 'nonveg'],
};

const KNOWN_ALLERGENS = new Set<string>(ALLERGEN_VALUES);

/**
 * Checks whether a dish satisfies the user's dietary restriction.
 */
export function isDishAllowedForDiet(
  dish: Pick<DishRecord, 'vegType' | 'jainFriendly'>,
  diet: Diet
): { allowed: boolean; reason?: string } {
  const allowedVeg = DIET_ALLOWED_VEG_TYPES[diet];
  if (!allowedVeg.includes(dish.vegType)) {
    return {
      allowed: false,
      reason: `Dish is "${dish.vegType}", which violates your "${diet}" diet.`,
    };
  }
  if (diet === 'jain' && !dish.jainFriendly) {
    return {
      allowed: false,
      reason: 'Dish is not marked Jain-friendly.',
    };
  }
  return { allowed: true };
}

/**
 * Merges immutable profile allergens with optional chat-mentioned exclusions.
 * Profile allergens can NEVER be removed by any caller or tool.
 */
export function mergeAllergens(
  profileAllergens: readonly Allergen[],
  extraExclusions: readonly string[] = []
): Allergen[] {
  const set = new Set<Allergen>(profileAllergens);
  for (const raw of extraExclusions) {
    const normalized = raw.trim().toLowerCase().replaceAll(' ', '_');
    if (KNOWN_ALLERGENS.has(normalized)) {
      set.add(normalized as Allergen);
    }
  }
  return Array.from(set).sort();
}

/**
 * Returns any allergens present in the dish that intersect the blocked list.
 */
export function findConflictingAllergens(
  dishAllergens: readonly Allergen[],
  blockedAllergens: readonly Allergen[]
): Allergen[] {
  const blocked = new Set(blockedAllergens);
  return dishAllergens.filter((a) => blocked.has(a));
}

export interface DishSafetyResult {
  safe: boolean;
  code?: 'DIET_VIOLATION' | 'ALLERGEN_VIOLATION';
  reason?: string;
  conflictingAllergens: Allergen[];
}

/**
 * Full dish safety check (diet + immutable profile allergens + extra exclusions).
 */
export function checkDishSafety(
  dish: Pick<DishRecord, 'vegType' | 'jainFriendly' | 'allergens'>,
  profile: Pick<UserProfileRecord, 'diet' | 'allergens'>,
  extraExclusions: readonly string[] = []
): DishSafetyResult {
  const dietCheck = isDishAllowedForDiet(dish, profile.diet);
  if (!dietCheck.allowed) {
    return {
      safe: false,
      code: 'DIET_VIOLATION',
      reason: dietCheck.reason,
      conflictingAllergens: [],
    };
  }

  const blocked = mergeAllergens(profile.allergens, extraExclusions);
  const conflicts = findConflictingAllergens(dish.allergens, blocked);
  if (conflicts.length > 0) {
    return {
      safe: false,
      code: 'ALLERGEN_VIOLATION',
      reason: `Dish contains blocked allergen(s): ${conflicts.join(', ')}.`,
      conflictingAllergens: conflicts,
    };
  }

  return { safe: true, conflictingAllergens: [] };
}

/**
 * Strips control chars, newlines, and collapses whitespace; truncates to maxLen.
 * Used on every structured string returned from restaurant/dish rows.
 */
export function sanitizeText(value: string, maxLen = MAX_SAFE_NAME_LENGTH): string {
  const cleaned = value
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, ' ')
    .replace(/[<>`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return cleaned.slice(0, maxLen).trimEnd();
}

/**
 * Strips all free text / descriptions from restaurant records before returning to tools or UI.
 */
export function toSafeRestaurant(
  restaurant: RestaurantRecord,
  distanceKm: number,
  estBaseEtaMinutes: number
): SafeRestaurant {
  return {
    id: restaurant.id,
    name: sanitizeText(restaurant.name, MAX_SAFE_NAME_LENGTH),
    city: sanitizeText(restaurant.city, MAX_SAFE_CITY_LENGTH),
    cuisines: restaurant.cuisines
      .slice(0, 6)
      .map((c) => sanitizeText(c, MAX_SAFE_CUISINE_LENGTH))
      .filter(Boolean),
    rating: Number(restaurant.rating.toFixed(1)),
    is_open: restaurant.isOpen,
    open_hours: sanitizeText(restaurant.openHours, 20),
    distance_km: Number(distanceKm.toFixed(2)),
    est_base_eta_minutes: Math.round(estBaseEtaMinutes),
  };
}

/**
 * Strips all free text / descriptions from dish records before returning to tools or UI.
 */
export function toSafeDish(
  dish: DishRecord,
  restaurantName: string,
  etaMinutes: number
): SafeDish {
  return {
    id: dish.id,
    restaurant_id: dish.restaurantId,
    restaurant_name: sanitizeText(restaurantName, MAX_SAFE_NAME_LENGTH),
    name: sanitizeText(dish.name, MAX_SAFE_NAME_LENGTH),
    category: sanitizeText(dish.category, MAX_SAFE_CUISINE_LENGTH),
    price_rupees: Math.round(dish.priceRupees),
    veg_type: dish.vegType,
    jain_friendly: dish.jainFriendly,
    allergens: dish.allergens.filter((a) => KNOWN_ALLERGENS.has(a)),
    spice_level: Math.min(5, Math.max(0, Math.round(dish.spiceLevel))),
    prep_minutes: Math.max(1, Math.round(dish.prepMinutes)),
    eta_minutes: Math.max(1, Math.round(etaMinutes)),
  };
}

/**
 * Hard budget cap check. Uses explicit request budget if provided, else profile default.
 */
export function checkBudget(
  totalRupees: number,
  budgetCapRupees: number
): { withinBudget: boolean; overByRupees: number } {
  const overBy = totalRupees - budgetCapRupees;
  return {
    withinBudget: overBy <= 0,
    overByRupees: Math.max(0, overBy),
  };
}

/**
 * Orders strictly above ₹2,000 require a second, separate confirmation.
 */
export function requiresHighValueConfirmation(totalRupees: number): boolean {
  return totalRupees > HIGH_VALUE_THRESHOLD_RUPEES;
}

/**
 * Generates a cryptographically random confirmation token (opaque to callers).
 */
export function generateConfirmationToken(): string {
  return `cfm_${crypto.randomBytes(24).toString('base64url')}`;
}

/**
 * Generates a cryptographically random MCP Bearer token.
 */
export function generateMcpToken(): string {
  return `twg_${crypto.randomBytes(32).toString('base64url')}`;
}

/**
 * SHA-256 hex digest for storing confirmation IDs and MCP tokens hashed in the DB.
 */
export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * Deterministic hash of cart contents (restaurant + sorted dish/qty/price).
 * Any change to items, quantities, restaurant, or server-side prices invalidates confirmations.
 */
export function computeCartContentsHash(
  restaurantId: string,
  items: readonly (CartItemRecord & { priceRupees: number })[]
): string {
  const normalized = [...items]
    .sort((a, b) => a.dishId.localeCompare(b.dishId))
    .map((i) => `${i.dishId}:${i.quantity}@${Math.round(i.priceRupees)}`)
    .join('|');
  return sha256Hex(`${restaurantId}#${normalized}`);
}

/**
 * Constant-time string comparison for hashes.
 */
export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}
