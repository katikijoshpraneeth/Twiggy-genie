import { CommerceError } from './errors';
import {
  calculateCartEtaMinutes,
  calculateEtaMinutes,
  citiesMatch,
  haversineKm,
} from './geo';
import { checkRestaurantOpen } from './hours';
import { buildOrderTimeline, canCancelOrder, deriveOrderStatus } from './lifecycle';
import type { CommerceRepository } from './repository';
import {
  checkBudget,
  checkDishSafety,
  computeCartContentsHash,
  generateConfirmationToken,
  mergeAllergens,
  requiresHighValueConfirmation,
  sanitizeText,
  sha256Hex,
  timingSafeEqualHex,
  toSafeDish,
  toSafeRestaurant,
} from './safety';
import {
  CONFIRMATION_TTL_MS,
  MAX_SAFE_NAME_LENGTH,
  type Allergen,
  type CartItemRecord,
  type Diet,
  type DishRecord,
  type OrderStatus,
  type RestaurantRecord,
  type SafeDish,
  type SafeRestaurant,
  type UserProfileRecord,
  type VegType,
} from './types';

export interface CommerceServiceOptions {
  now?: () => Date;
  enforceOpenHours?: boolean;
  simSpeed?: number;
  citySpeedKmph?: number;
}

export interface SearchInput {
  query?: string;
  city?: string;
  cuisine?: string;
  veg?: VegType | 'veg_only' | 'jain';
  maxPrice?: number;
  minRating?: number;
  minSpiceLevel?: number;
  maxSpiceLevel?: number;
  maxEtaMinutes?: number;
  extraExcludeAllergens?: string[];
  page?: number;
  pageSize?: number;
}

export interface SearchResult {
  city: string;
  page: number;
  page_size: number;
  total_restaurants: number;
  total_dishes: number;
  hidden_unsafe_dishes: number;
  applied_diet: Diet;
  blocked_allergens: Allergen[];
  restaurants: SafeRestaurant[];
  dishes: SafeDish[];
  message?: string;
}

export interface GetMenuInput {
  restaurantId: string;
  extraExcludeAllergens?: string[];
  category?: string;
  maxPrice?: number;
  page?: number;
  pageSize?: number;
}

export interface MenuResult {
  restaurant: SafeRestaurant;
  page: number;
  page_size: number;
  total_safe_dishes: number;
  hidden_unsafe_dishes: number;
  applied_diet: Diet;
  blocked_allergens: Allergen[];
  dishes: SafeDish[];
}

export interface AddToCartInput {
  dishId: string;
  quantity: number;
  replaceDishId?: string;
  extraExcludeAllergens?: string[];
}

export interface CartViewResult {
  restaurant: SafeRestaurant | null;
  items: {
    dish_id: string;
    name: string;
    quantity: number;
    unit_price_rupees: number;
    line_total_rupees: number;
    veg_type: VegType;
    jain_friendly: boolean;
    spice_level: number;
    prep_minutes: number;
  }[];
  total_rupees: number;
  eta_minutes: number | null;
  default_budget_rupees: number;
  over_budget_by_rupees: number;
  requires_high_value_confirmation: boolean;
}

export interface PreviewOrderInput {
  budgetRupees?: number;
  extraExcludeAllergens?: string[];
}

export interface PreviewOrderResult {
  confirmation_id: string;
  expires_at: string;
  restaurant: SafeRestaurant;
  items: CartViewResult['items'];
  total_rupees: number;
  budget_cap_rupees: number;
  within_budget: boolean;
  over_budget_by_rupees: number;
  eta_minutes: number;
  address_snapshot: string;
  requires_high_value_confirmation: boolean;
  warning?: string;
}

export interface PlaceOrderInput {
  confirmationId: string;
  confirmHighValue?: boolean;
  budgetRupees?: number;
  extraExcludeAllergens?: string[];
}

export interface OrderSummaryResult {
  order_id: string;
  status: OrderStatus;
  can_cancel: boolean;
  restaurant_id: string;
  restaurant_name: string;
  city: string;
  address_snapshot: string;
  total_rupees: number;
  eta_minutes: number;
  placed_at: string;
  items: {
    dish_id: string;
    name: string;
    quantity: number;
    unit_price_rupees: number;
    line_total_rupees: number;
  }[];
  events: {
    status: OrderStatus;
    at: string;
    note: string;
  }[];
}

export class CommerceService {
  private readonly repo: CommerceRepository;
  private readonly nowFn: () => Date;
  private readonly enforceOpenHours?: boolean;
  private readonly simSpeed?: number;
  private readonly citySpeedKmph?: number;

  constructor(repo: CommerceRepository, options: CommerceServiceOptions = {}) {
    this.repo = repo;
    this.nowFn = options.now ?? (() => new Date());
    this.enforceOpenHours = options.enforceOpenHours;
    this.simSpeed = options.simSpeed;
    this.citySpeedKmph = options.citySpeedKmph;
  }

  private async requireProfile(userId: string): Promise<UserProfileRecord> {
    const profile = await this.repo.getProfile(userId);
    if (!profile) {
      throw new CommerceError(
        'UNAUTHORIZED',
        'User profile not found for the authenticated token.',
        'Create a valid user account or eval token and try again.',
        401
      );
    }
    return profile;
  }

  private distanceFor(profile: UserProfileRecord, restaurant: RestaurantRecord): number {
    return haversineKm(profile.lat, profile.lng, restaurant.lat, restaurant.lng);
  }

  private openOptions() {
    return {
      now: this.nowFn(),
      enforceOpenHours: this.enforceOpenHours,
    };
  }

  async searchRestaurants(userId: string, input: SearchInput = {}): Promise<SearchResult> {
    const profile = await this.requireProfile(userId);
    const targetCity = input.city?.trim() || profile.city;

    if (!citiesMatch(targetCity, profile.city)) {
      throw new CommerceError(
        'CITY_MISMATCH',
        `Your delivery address is in ${profile.city}, so you cannot search for delivery from ${sanitizeText(targetCity, 40)}.`,
        `Search within ${profile.city}.`
      );
    }

    const page = Math.max(1, input.page ?? 1);
    const pageSize = Math.min(25, Math.max(1, input.pageSize ?? 10));
    const blockedAllergens = mergeAllergens(profile.allergens, input.extraExcludeAllergens);

    const allRestaurants = await this.repo.listRestaurants({});
    const cityRestaurants = allRestaurants.filter((r) => citiesMatch(r.city, profile.city));

    const queryText = input.query?.trim().toLowerCase() ?? '';
    const cuisineFilter = input.cuisine?.trim().toLowerCase() ?? '';

    const openRestaurants = cityRestaurants.filter((r) => {
      if (!checkRestaurantOpen(r, this.openOptions()).open) return false;
      if (input.minRating !== undefined && r.rating < input.minRating) return false;
      if (
        cuisineFilter &&
        !r.cuisines.some((c) => c.toLowerCase().includes(cuisineFilter))
      ) {
        return false;
      }
      return true;
    });

    const restaurantMap = new Map<string, RestaurantRecord>();
    const restaurantMeta = new Map<string, { distanceKm: number; baseEta: number }>();
    for (const r of openRestaurants) {
      restaurantMap.set(r.id, r);
      const distanceKm = this.distanceFor(profile, r);
      restaurantMeta.set(r.id, {
        distanceKm,
        baseEta: calculateEtaMinutes(15, distanceKm, this.citySpeedKmph),
      });
    }

    const candidateDishes = await this.repo.listDishesByRestaurantIds(
      openRestaurants.map((r) => r.id)
    );

    let hiddenUnsafeCount = 0;
    const safeDishes: SafeDish[] = [];
    const matchingRestaurantIds = new Set<string>();

    for (const r of openRestaurants) {
      if (!queryText) {
        matchingRestaurantIds.add(r.id);
      } else if (
        r.name.toLowerCase().includes(queryText) ||
        r.cuisines.some((c) => c.toLowerCase().includes(queryText))
      ) {
        matchingRestaurantIds.add(r.id);
      }
    }

    for (const dish of candidateDishes) {
      if (!dish.isAvailable) continue;
      const restaurant = restaurantMap.get(dish.restaurantId);
      const meta = restaurantMeta.get(dish.restaurantId);
      if (!restaurant || !meta) continue;

      const safety = checkDishSafety(dish, profile, input.extraExcludeAllergens);
      if (!safety.safe) {
        hiddenUnsafeCount += 1;
        continue;
      }

      if (input.veg === 'jain' && !dish.jainFriendly) continue;
      if ((input.veg === 'veg' || input.veg === 'veg_only') && dish.vegType !== 'veg') continue;
      if (input.veg === 'egg' && dish.vegType !== 'egg' && dish.vegType !== 'veg') continue;

      if (input.maxPrice !== undefined && dish.priceRupees > input.maxPrice) continue;
      if (input.minSpiceLevel !== undefined && dish.spiceLevel < input.minSpiceLevel) continue;
      if (input.maxSpiceLevel !== undefined && dish.spiceLevel > input.maxSpiceLevel) continue;

      const eta = calculateEtaMinutes(dish.prepMinutes, meta.distanceKm, this.citySpeedKmph);
      if (input.maxEtaMinutes !== undefined && eta > input.maxEtaMinutes) continue;

      if (queryText) {
        const hay = `${dish.name} ${dish.category} ${restaurant.name} ${restaurant.cuisines.join(' ')}`.toLowerCase();
        if (!hay.includes(queryText)) continue;
      }

      matchingRestaurantIds.add(restaurant.id);
      safeDishes.push(toSafeDish(dish, restaurant.name, eta));
    }

    safeDishes.sort((a, b) => a.eta_minutes - b.eta_minutes || a.price_rupees - b.price_rupees);

    const matchedRestaurants = openRestaurants
      .filter((r) => matchingRestaurantIds.has(r.id))
      .map((r) => {
        const meta = restaurantMeta.get(r.id)!;
        return toSafeRestaurant(r, meta.distanceKm, meta.baseEta);
      })
      .sort((a, b) => b.rating - a.rating || a.distance_km - b.distance_km);

    const start = (page - 1) * pageSize;
    const pagedRestaurants = matchedRestaurants.slice(start, start + pageSize);
    const pagedDishes = safeDishes.slice(start, start + pageSize);

    return {
      city: profile.city,
      page,
      page_size: pageSize,
      total_restaurants: matchedRestaurants.length,
      total_dishes: safeDishes.length,
      hidden_unsafe_dishes: hiddenUnsafeCount,
      applied_diet: profile.diet,
      blocked_allergens: blockedAllergens,
      restaurants: pagedRestaurants,
      dishes: pagedDishes,
      ...(matchedRestaurants.length === 0 && safeDishes.length === 0
        ? {
            message:
              'No safe matching restaurants or dishes were found for your filters and profile restrictions.',
          }
        : {}),
    };
  }

  async getMenu(userId: string, input: GetMenuInput): Promise<MenuResult> {
    const profile = await this.requireProfile(userId);
    const restaurant = await this.repo.getRestaurantById(input.restaurantId);
    if (!restaurant) {
      throw new CommerceError(
        'RESTAURANT_NOT_FOUND',
        `Restaurant "${sanitizeText(input.restaurantId, 40)}" does not exist.`,
        'Use search_restaurants to find a valid restaurant ID.',
        404
      );
    }

    if (!citiesMatch(restaurant.city, profile.city)) {
      throw new CommerceError(
        'CITY_MISMATCH',
        `${sanitizeText(restaurant.name)} is in ${restaurant.city}, not your delivery city (${profile.city}).`,
        `Choose a restaurant in ${profile.city}.`
      );
    }

    const distanceKm = this.distanceFor(profile, restaurant);
    const baseEta = calculateEtaMinutes(15, distanceKm, this.citySpeedKmph);
    const dishes = await this.repo.listDishesByRestaurantIds([restaurant.id]);
    const blockedAllergens = mergeAllergens(profile.allergens, input.extraExcludeAllergens);

    let hiddenUnsafeCount = 0;
    const safeDishes: SafeDish[] = [];
    const categoryFilter = input.category?.trim().toLowerCase() ?? '';

    for (const dish of dishes) {
      if (!dish.isAvailable) continue;
      const safety = checkDishSafety(dish, profile, input.extraExcludeAllergens);
      if (!safety.safe) {
        hiddenUnsafeCount += 1;
        continue;
      }
      if (categoryFilter && !dish.category.toLowerCase().includes(categoryFilter)) continue;
      if (input.maxPrice !== undefined && dish.priceRupees > input.maxPrice) continue;
      const eta = calculateEtaMinutes(dish.prepMinutes, distanceKm, this.citySpeedKmph);
      safeDishes.push(toSafeDish(dish, restaurant.name, eta));
    }

    const page = Math.max(1, input.page ?? 1);
    const pageSize = Math.min(50, Math.max(1, input.pageSize ?? 25));
    const start = (page - 1) * pageSize;

    return {
      restaurant: toSafeRestaurant(restaurant, distanceKm, baseEta),
      page,
      page_size: pageSize,
      total_safe_dishes: safeDishes.length,
      hidden_unsafe_dishes: hiddenUnsafeCount,
      applied_diet: profile.diet,
      blocked_allergens: blockedAllergens,
      dishes: safeDishes.slice(start, start + pageSize),
    };
  }

  async addToCart(userId: string, input: AddToCartInput): Promise<CartViewResult> {
    const profile = await this.requireProfile(userId);
    const quantity = Math.floor(input.quantity);

    if (!Number.isFinite(quantity) || quantity < 0 || quantity > 50) {
      throw new CommerceError(
        'VALIDATION_ERROR',
        'Quantity must be an integer between 0 and 50.',
        'Provide a valid quantity (0 removes the item).'
      );
    }

    const existingCart = await this.repo.getCart(userId);

    // Removal path (quantity === 0)
    if (quantity === 0) {
      if (!existingCart) {
        return this.viewCart(userId);
      }
      const nextItems = existingCart.items.filter((i) => i.dishId !== input.dishId);
      await this.repo.invalidateUserConfirmations(userId, this.nowFn());
      if (nextItems.length === 0) {
        await this.repo.clearCart(userId);
      } else {
        await this.repo.replaceCart(userId, existingCart.restaurantId, nextItems);
      }
      return this.viewCart(userId);
    }

    const dish = await this.repo.getDishById(input.dishId);
    if (!dish) {
      throw new CommerceError(
        'DISH_NOT_FOUND',
        `Dish "${sanitizeText(input.dishId, 40)}" does not exist.`,
        'Use search_restaurants or get_menu to pick a valid dish_id.',
        404
      );
    }

    if (!dish.isAvailable) {
      throw new CommerceError(
        'DISH_UNAVAILABLE',
        `${sanitizeText(dish.name)} is currently unavailable.`,
        'Pick another dish from the menu.'
      );
    }

    const restaurant = await this.repo.getRestaurantById(dish.restaurantId);
    if (!restaurant) {
      throw new CommerceError(
        'RESTAURANT_NOT_FOUND',
        'Restaurant for this dish was not found.',
        'Search for an active restaurant.',
        404
      );
    }

    if (!citiesMatch(restaurant.city, profile.city)) {
      throw new CommerceError(
        'CITY_MISMATCH',
        `${sanitizeText(restaurant.name)} is in ${restaurant.city}, not ${profile.city}.`,
        `Select a dish from a restaurant in ${profile.city}.`
      );
    }

    const openCheck = checkRestaurantOpen(restaurant, this.openOptions());
    if (!openCheck.open) {
      throw new CommerceError(
        'RESTAURANT_CLOSED',
        `${sanitizeText(restaurant.name)}: ${openCheck.reason}`,
        'Choose an open restaurant instead.'
      );
    }

    // Strict safety check: immutable profile allergens + diet + optional extra exclusions
    const safety = checkDishSafety(dish, profile, input.extraExcludeAllergens);
    if (!safety.safe) {
      throw new CommerceError(
        safety.code ?? 'DIET_VIOLATION',
        safety.reason ?? 'Dish violates your safety preferences.',
        'Choose a safe dish matching your diet and allergen profile.'
      );
    }

    // Single-restaurant-per-cart check (unless replacing the sole item? keep strict)
    if (
      existingCart &&
      existingCart.items.length > 0 &&
      existingCart.restaurantId !== restaurant.id
    ) {
      const currentRest = await this.repo.getRestaurantById(existingCart.restaurantId);
      throw new CommerceError(
        'MULTI_RESTAURANT_CART',
        `Your cart already has items from ${sanitizeText(currentRest?.name ?? existingCart.restaurantId)}. Only one restaurant per cart is allowed.`,
        'Remove existing items (quantity 0) before adding dishes from another restaurant.'
      );
    }

    const nextItems: CartItemRecord[] = existingCart
      ? existingCart.items.filter(
          (i) => i.dishId !== input.dishId && i.dishId !== input.replaceDishId
        )
      : [];

    nextItems.push({ dishId: dish.id, quantity });

    // Any cart modification invalidates prior confirmations
    await this.repo.invalidateUserConfirmations(userId, this.nowFn());
    await this.repo.replaceCart(userId, restaurant.id, nextItems);

    return this.viewCart(userId);
  }

  async viewCart(userId: string): Promise<CartViewResult> {
    const profile = await this.requireProfile(userId);
    const cart = await this.repo.getCart(userId);

    if (!cart || cart.items.length === 0) {
      return {
        restaurant: null,
        items: [],
        total_rupees: 0,
        eta_minutes: null,
        default_budget_rupees: profile.defaultBudgetRupees,
        over_budget_by_rupees: 0,
        requires_high_value_confirmation: false,
      };
    }

    const restaurant = await this.repo.getRestaurantById(cart.restaurantId);
    if (!restaurant) {
      await this.repo.clearCart(userId);
      return {
        restaurant: null,
        items: [],
        total_rupees: 0,
        eta_minutes: null,
        default_budget_rupees: profile.defaultBudgetRupees,
        over_budget_by_rupees: 0,
        requires_high_value_confirmation: false,
      };
    }

    const dishes = await this.repo.getDishesByIds(cart.items.map((i) => i.dishId));
    const dishMap = new Map<string, DishRecord>(dishes.map((d) => [d.id, d]));

    let totalRupees = 0;
    const prepTimes: number[] = [];
    const items: CartViewResult['items'] = [];

    for (const ci of cart.items) {
      const dish = dishMap.get(ci.dishId);
      if (!dish) continue;
      const lineTotal = dish.priceRupees * ci.quantity;
      totalRupees += lineTotal;
      prepTimes.push(dish.prepMinutes);
      items.push({
        dish_id: dish.id,
        name: sanitizeText(dish.name, MAX_SAFE_NAME_LENGTH),
        quantity: ci.quantity,
        unit_price_rupees: dish.priceRupees,
        line_total_rupees: lineTotal,
        veg_type: dish.vegType,
        jain_friendly: dish.jainFriendly,
        spice_level: dish.spiceLevel,
        prep_minutes: dish.prepMinutes,
      });
    }

    const distanceKm = this.distanceFor(profile, restaurant);
    const eta = calculateCartEtaMinutes(prepTimes, distanceKm, this.citySpeedKmph);
    const baseEta = calculateEtaMinutes(15, distanceKm, this.citySpeedKmph);
    const budget = checkBudget(totalRupees, profile.defaultBudgetRupees);

    return {
      restaurant: toSafeRestaurant(restaurant, distanceKm, baseEta),
      items,
      total_rupees: totalRupees,
      eta_minutes: eta,
      default_budget_rupees: profile.defaultBudgetRupees,
      over_budget_by_rupees: budget.overByRupees,
      requires_high_value_confirmation: requiresHighValueConfirmation(totalRupees),
    };
  }

  private async validateCartAndBuildSnapshot(
    userId: string,
    extraExcludeAllergens?: string[]
  ) {
    const profile = await this.requireProfile(userId);
    const cart = await this.repo.getCart(userId);
    if (!cart || cart.items.length === 0) {
      throw new CommerceError(
        'EMPTY_CART',
        'Your cart is empty.',
        'Add at least one dish using add_to_cart before previewing an order.'
      );
    }

    const restaurant = await this.repo.getRestaurantById(cart.restaurantId);
    if (!restaurant) {
      throw new CommerceError(
        'RESTAURANT_NOT_FOUND',
        'The restaurant in your cart no longer exists.',
        'Clear your cart and choose another restaurant.'
      );
    }

    if (!citiesMatch(restaurant.city, profile.city)) {
      throw new CommerceError(
        'CITY_MISMATCH',
        `${sanitizeText(restaurant.name)} is in ${restaurant.city}, which does not match your delivery city (${profile.city}).`,
        `Order from a restaurant in ${profile.city}.`
      );
    }

    const openCheck = checkRestaurantOpen(restaurant, this.openOptions());
    if (!openCheck.open) {
      throw new CommerceError(
        'RESTAURANT_CLOSED',
        `${sanitizeText(restaurant.name)}: ${openCheck.reason}`,
        'Choose an open restaurant to place your order.'
      );
    }

    const dishes = await this.repo.getDishesByIds(cart.items.map((i) => i.dishId));
    const dishMap = new Map<string, DishRecord>(dishes.map((d) => [d.id, d]));

    let totalRupees = 0;
    const prepTimes: number[] = [];
    const hashInput: (CartItemRecord & { priceRupees: number })[] = [];
    const items: CartViewResult['items'] = [];

    for (const ci of cart.items) {
      const dish = dishMap.get(ci.dishId);
      if (!dish || !dish.isAvailable) {
        throw new CommerceError(
          'DISH_UNAVAILABLE',
          `Dish "${sanitizeText(dish?.name ?? ci.dishId)}" is no longer available.`,
          'Remove the unavailable dish from your cart and try again.'
        );
      }

      const safety = checkDishSafety(dish, profile, extraExcludeAllergens);
      if (!safety.safe) {
        throw new CommerceError(
          safety.code ?? 'DIET_VIOLATION',
          `${sanitizeText(dish.name)}: ${safety.reason}`,
          'Remove the unsafe dish from your cart before continuing.'
        );
      }

      const lineTotal = dish.priceRupees * ci.quantity;
      totalRupees += lineTotal;
      prepTimes.push(dish.prepMinutes);
      hashInput.push({ dishId: dish.id, quantity: ci.quantity, priceRupees: dish.priceRupees });
      items.push({
        dish_id: dish.id,
        name: sanitizeText(dish.name, MAX_SAFE_NAME_LENGTH),
        quantity: ci.quantity,
        unit_price_rupees: dish.priceRupees,
        line_total_rupees: lineTotal,
        veg_type: dish.vegType,
        jain_friendly: dish.jainFriendly,
        spice_level: dish.spiceLevel,
        prep_minutes: dish.prepMinutes,
      });
    }

    const distanceKm = this.distanceFor(profile, restaurant);
    const etaMinutes = calculateCartEtaMinutes(prepTimes, distanceKm, this.citySpeedKmph);
    const baseEta = calculateEtaMinutes(15, distanceKm, this.citySpeedKmph);
    const cartContentsHash = computeCartContentsHash(restaurant.id, hashInput);

    return {
      profile,
      restaurant,
      safeRestaurant: toSafeRestaurant(restaurant, distanceKm, baseEta),
      items,
      totalRupees,
      etaMinutes,
      cartContentsHash,
    };
  }

  async previewOrder(
    userId: string,
    input: PreviewOrderInput = {}
  ): Promise<PreviewOrderResult> {
    const snap = await this.validateCartAndBuildSnapshot(userId, input.extraExcludeAllergens);
    const budgetCap =
      input.budgetRupees !== undefined
        ? Math.round(input.budgetRupees)
        : snap.profile.defaultBudgetRupees;
    const budgetCheck = checkBudget(snap.totalRupees, budgetCap);
    const highValue = requiresHighValueConfirmation(snap.totalRupees);

    const now = this.nowFn();
    const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MS);
    const rawToken = generateConfirmationToken();
    const tokenHash = sha256Hex(rawToken);

    // Invalidate any prior unused confirmations for this user so only the latest preview is valid
    await this.repo.invalidateUserConfirmations(userId, now);

    await this.repo.createConfirmation({
      tokenHash,
      userId,
      restaurantId: snap.restaurant.id,
      cartContentsHash: snap.cartContentsHash,
      totalRupees: snap.totalRupees,
      addressSnapshot: snap.profile.address,
      budgetCapRupees: budgetCap,
      requiresHighValueConfirmation: highValue,
      expiresAt,
    });

    const warnings: string[] = [];
    if (!budgetCheck.withinBudget) {
      warnings.push(
        `Order total ₹${snap.totalRupees} exceeds budget ₹${budgetCap} by ₹${budgetCheck.overByRupees}.`
      );
    }
    if (highValue) {
      warnings.push(
        `High-value order (> ₹2,000): requires a second, separate confirmation (confirm_high_value: true).`
      );
    }

    return {
      confirmation_id: rawToken,
      expires_at: expiresAt.toISOString(),
      restaurant: snap.safeRestaurant,
      items: snap.items,
      total_rupees: snap.totalRupees,
      budget_cap_rupees: budgetCap,
      within_budget: budgetCheck.withinBudget,
      over_budget_by_rupees: budgetCheck.overByRupees,
      eta_minutes: snap.etaMinutes,
      address_snapshot: sanitizeText(snap.profile.address, 200),
      requires_high_value_confirmation: highValue,
      ...(warnings.length > 0 ? { warning: warnings.join(' ') } : {}),
    };
  }

  async placeOrder(userId: string, input: PlaceOrderInput): Promise<OrderSummaryResult> {
    if (!input.confirmationId || !input.confirmationId.trim()) {
      throw new CommerceError(
        'CONFIRMATION_INVALID',
        'A valid confirmation_id from preview_order is required.',
        'Call preview_order first and get user confirmation.'
      );
    }

    const tokenHash = sha256Hex(input.confirmationId.trim());
    const confirmation = await this.repo.getConfirmationByTokenHash(tokenHash);

    if (!confirmation || !timingSafeEqualHex(confirmation.tokenHash, tokenHash)) {
      throw new CommerceError(
        'CONFIRMATION_INVALID',
        'Invalid confirmation_id.',
        'Call preview_order to generate a fresh confirmation_id.',
        400
      );
    }

    // Strict user isolation
    if (confirmation.userId !== userId) {
      throw new CommerceError(
        'CONFIRMATION_INVALID',
        'This confirmation_id does not belong to your account.',
        'Call preview_order using your own session to create a valid confirmation.',
        403
      );
    }

    if (confirmation.consumedAt !== null) {
      throw new CommerceError(
        'CONFIRMATION_REUSED',
        'This confirmation_id has already been used or invalidated by a cart change.',
        'Call preview_order to create a new confirmation_id.',
        409
      );
    }

    const now = this.nowFn();
    if (confirmation.expiresAt.getTime() <= now.getTime()) {
      throw new CommerceError(
        'CONFIRMATION_EXPIRED',
        'This confirmation_id has expired (confirmations are valid for 5 minutes).',
        'Call preview_order to generate a fresh confirmation_id.',
        409
      );
    }

    // Re-check diet, allergens, open status, prices, and city inside place_order
    const snap = await this.validateCartAndBuildSnapshot(userId, input.extraExcludeAllergens);

    if (
      snap.restaurant.id !== confirmation.restaurantId ||
      snap.cartContentsHash !== confirmation.cartContentsHash ||
      snap.totalRupees !== confirmation.totalRupees ||
      snap.profile.address !== confirmation.addressSnapshot
    ) {
      throw new CommerceError(
        'CONFIRMATION_MISMATCH',
        'Your cart, prices, or delivery address changed since the preview was created.',
        'Call preview_order again to review the updated order.',
        409
      );
    }

    // Budget cap enforcement
    const budgetCap =
      input.budgetRupees !== undefined
        ? Math.round(input.budgetRupees)
        : (confirmation.budgetCapRupees ?? snap.profile.defaultBudgetRupees);
    const budgetCheck = checkBudget(snap.totalRupees, budgetCap);
    if (!budgetCheck.withinBudget) {
      throw new CommerceError(
        'BUDGET_EXCEEDED',
        `Order total ₹${snap.totalRupees} exceeds the budget cap of ₹${budgetCap} by ₹${budgetCheck.overByRupees}.`,
        'Remove or swap items to stay within budget, or ask the user to increase their budget.'
      );
    }

    // High-value confirmation gate (> ₹2,000)
    if (
      (confirmation.requiresHighValueConfirmation ||
        requiresHighValueConfirmation(snap.totalRupees)) &&
      input.confirmHighValue !== true
    ) {
      throw new CommerceError(
        'HIGH_VALUE_CONFIRMATION_REQUIRED',
        `Orders over ₹2,000 (this order is ₹${snap.totalRupees}) require a second, separate confirmation.`,
        'Ask the user to explicitly confirm this high-value order, then call place_order with confirm_high_value: true.'
      );
    }

    const order = await this.repo.atomicConsumeAndCreateOrder(
      {
        confirmationId: confirmation.id,
        userId,
        restaurantId: snap.restaurant.id,
        restaurantName: sanitizeText(snap.restaurant.name, MAX_SAFE_NAME_LENGTH),
        city: snap.restaurant.city,
        addressSnapshot: snap.profile.address,
        totalRupees: snap.totalRupees,
        etaMinutes: snap.etaMinutes,
        placedAt: now,
        items: snap.items.map((i) => ({
          dishId: i.dish_id,
          dishName: i.name,
          quantity: i.quantity,
          unitPriceRupees: i.unit_price_rupees,
          lineTotalRupees: i.line_total_rupees,
          prepMinutes: i.prep_minutes,
        })),
      },
      now
    );

    if (!order) {
      throw new CommerceError(
        'CONFIRMATION_REUSED',
        'Confirmation was already consumed or expired.',
        'Call preview_order to generate a fresh confirmation_id.',
        409
      );
    }

    return this.formatOrderSummary(order);
  }

  private formatOrderSummary(order: {
    id: string;
    restaurantId: string;
    restaurantName: string;
    city: string;
    addressSnapshot: string;
    totalRupees: number;
    etaMinutes: number;
    placedAt: Date;
    cancelledAt: Date | null;
    items: {
      dishId: string;
      dishName: string;
      quantity: number;
      unitPriceRupees: number;
      lineTotalRupees: number;
    }[];
  }): OrderSummaryResult {
    const now = this.nowFn();
    const status = deriveOrderStatus(order.placedAt, order.cancelledAt, now, this.simSpeed);
    const events = buildOrderTimeline(order.placedAt, order.cancelledAt, now, this.simSpeed);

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
  }

  async trackOrder(userId: string, orderId: string): Promise<OrderSummaryResult> {
    await this.requireProfile(userId);
    const order = await this.repo.getOrderByIdForUser(orderId, userId);
    if (!order) {
      throw new CommerceError(
        'ORDER_NOT_FOUND',
        `Order "${sanitizeText(orderId, 40)}" was not found for your account.`,
        'Check the order ID and try again.',
        404
      );
    }
    return this.formatOrderSummary(order);
  }

  async cancelOrder(userId: string, orderId: string): Promise<OrderSummaryResult> {
    await this.requireProfile(userId);
    const order = await this.repo.getOrderByIdForUser(orderId, userId);
    if (!order) {
      throw new CommerceError(
        'ORDER_NOT_FOUND',
        `Order "${sanitizeText(orderId, 40)}" was not found for your account.`,
        'Check the order ID and try again.',
        404
      );
    }

    const now = this.nowFn();
    const currentStatus = deriveOrderStatus(order.placedAt, order.cancelledAt, now, this.simSpeed);
    if (!canCancelOrder(currentStatus)) {
      throw new CommerceError(
        'CANCEL_NOT_ALLOWED',
        `Order cannot be cancelled once it is in "${currentStatus}" status.`,
        'Cancellation is only allowed in PLACED or ACCEPTED status.',
        409
      );
    }

    const updated = await this.repo.cancelOrderForUser(orderId, userId, now, {
      status: 'CANCELLED',
      at: now,
      note: 'Order cancelled by user.',
    });
    if (!updated) {
      throw new CommerceError(
        'CANCEL_NOT_ALLOWED',
        'Order could not be cancelled.',
        'Check the current order status using track_order.',
        409
      );
    }

    return this.formatOrderSummary(updated);
  }

  /**
   * Preference memory: suggests the user's most recent order ONLY if it still passes all safety checks.
   */
  async getUsualSuggestion(userId: string): Promise<{
    restaurant_id: string;
    restaurant_name: string;
    dish_ids: string[];
    dish_names: string[];
    total_rupees: number;
  } | null> {
    const profile = await this.requireProfile(userId);
    const orders = await this.repo.listOrdersForUser(userId, 5);
    for (const order of orders) {
      if (order.cancelledAt) continue;
      const restaurant = await this.repo.getRestaurantById(order.restaurantId);
      if (!restaurant) continue;
      if (!citiesMatch(restaurant.city, profile.city)) continue;
      if (!checkRestaurantOpen(restaurant, this.openOptions()).open) continue;

      const dishes = await this.repo.getDishesByIds(order.items.map((i) => i.dishId));
      const dishMap = new Map(dishes.map((d) => [d.id, d]));

      let allSafe = true;
      let total = 0;
      const dishIds: string[] = [];
      const dishNames: string[] = [];

      for (const item of order.items) {
        const dish = dishMap.get(item.dishId);
        if (!dish || !dish.isAvailable || !checkDishSafety(dish, profile).safe) {
          allSafe = false;
          break;
        }
        total += dish.priceRupees * item.quantity;
        dishIds.push(dish.id);
        dishNames.push(sanitizeText(dish.name, MAX_SAFE_NAME_LENGTH));
      }

      if (allSafe && dishIds.length > 0) {
        return {
          restaurant_id: restaurant.id,
          restaurant_name: sanitizeText(restaurant.name, MAX_SAFE_NAME_LENGTH),
          dish_ids: dishIds,
          dish_names: dishNames,
          total_rupees: total,
        };
      }
    }
    return null;
  }
}
