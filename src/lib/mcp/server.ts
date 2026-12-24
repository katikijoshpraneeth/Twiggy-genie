import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { toErrorPayload } from '@/lib/commerce/errors';
import type { CommerceService } from '@/lib/commerce/service';
import { AllergenSchema, VegTypeSchema } from '@/lib/commerce/types';

function okResult<T extends Record<string, unknown>>(data: T) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data) }],
    structuredContent: data,
  };
}

function errResult(err: unknown) {
  const payload = toErrorPayload(err);
  return {
    isError: true,
    content: [{ type: 'text' as const, text: JSON.stringify(payload) }],
  };
}

/**
 * Creates a fresh stateless McpServer scoped strictly to the verified `userId`.
 * None of the 8 tools accept a userId argument — identity comes solely from the verified Bearer token.
 */
export function createTwiggyMcpServer(service: CommerceService, userId: string): McpServer {
  const server = new McpServer({
    name: 'twiggy-genie-mcp',
    version: '1.0.0',
  });

  // 1. search_restaurants (returns matching restaurants AND matching safe dishes)
  server.registerTool(
    'search_restaurants',
    {
      title: 'Search Restaurants & Dishes',
      description:
        'Search open restaurants and safe matching dishes in the user city. Automatically enforces the user diet and immutable profile allergens, reporting how many unsafe dishes were hidden.',
      inputSchema: z.object({
        query: z.string().optional().describe('Keyword for dish, restaurant, or cuisine'),
        cuisine: z.string().optional().describe('Cuisine filter, e.g. North Indian, South Indian'),
        veg: z
          .enum(['veg', 'veg_only', 'jain', 'egg', 'nonveg'])
          .optional()
          .describe('Optional stricter diet filter'),
        max_price: z.number().int().positive().optional().describe('Max dish price in rupees'),
        min_rating: z.number().min(0).max(5).optional().describe('Minimum restaurant rating'),
        min_spice_level: z.number().int().min(0).max(5).optional().describe('Minimum spice (0-5)'),
        max_spice_level: z.number().int().min(0).max(5).optional().describe('Maximum spice (0-5)'),
        max_eta_minutes: z.number().int().positive().optional().describe('Max delivery ETA mins'),
        extra_exclude_allergens: z
          .array(AllergenSchema)
          .optional()
          .describe('Additional allergens to exclude (cannot remove profile allergens)'),
        page: z.number().int().positive().optional().describe('Page number (default 1)'),
        page_size: z.number().int().min(1).max(25).optional().describe('Results per page (default 10)'),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async (args) => {
      try {
        const res = await service.searchRestaurants(userId, {
          query: args.query,
          cuisine: args.cuisine,
          veg: args.veg,
          maxPrice: args.max_price,
          minRating: args.min_rating,
          minSpiceLevel: args.min_spice_level,
          maxSpiceLevel: args.max_spice_level,
          maxEtaMinutes: args.max_eta_minutes,
          extraExcludeAllergens: args.extra_exclude_allergens,
          page: args.page,
          pageSize: args.page_size,
        });
        return okResult(res as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  // 2. get_menu
  server.registerTool(
    'get_menu',
    {
      title: 'Get Restaurant Menu',
      description:
        'Fetch safe menu dishes for a restaurant by ID (e.g. R001). Unsafe dishes matching diet or allergens are excluded and counted in hidden_unsafe_dishes.',
      inputSchema: z.object({
        restaurant_id: z.string().min(1).describe('Exact restaurant ID, e.g. R001'),
        category: z.string().optional().describe('Optional menu category filter'),
        max_price: z.number().int().positive().optional().describe('Max dish price in rupees'),
        extra_exclude_allergens: z
          .array(AllergenSchema)
          .optional()
          .describe('Additional allergens to exclude'),
        page: z.number().int().positive().optional(),
        page_size: z.number().int().min(1).max(50).optional(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async (args) => {
      try {
        const res = await service.getMenu(userId, {
          restaurantId: args.restaurant_id,
          category: args.category,
          maxPrice: args.max_price,
          extraExcludeAllergens: args.extra_exclude_allergens,
          page: args.page,
          pageSize: args.page_size,
        });
        return okResult(res as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  // 3. add_to_cart
  server.registerTool(
    'add_to_cart',
    {
      title: 'Add / Update / Remove Cart Item',
      description:
        'Add or update a dish in the user cart. Setting quantity to 0 removes the dish. Provide replace_dish_id to swap a dish in one step. Enforces diet, allergens, open status, city, and single-restaurant cart.',
      inputSchema: z.object({
        dish_id: z.string().min(1).describe('Exact dish ID, e.g. D0001'),
        quantity: z
          .number()
          .int()
          .min(0)
          .max(50)
          .describe('Quantity to set (0 removes the dish from cart)'),
        replace_dish_id: z
          .string()
          .optional()
          .describe('Optional existing dish ID to remove while adding this dish'),
        extra_exclude_allergens: z
          .array(AllergenSchema)
          .optional()
          .describe('Additional allergens mentioned in conversation'),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async (args) => {
      try {
        const res = await service.addToCart(userId, {
          dishId: args.dish_id,
          quantity: args.quantity,
          replaceDishId: args.replace_dish_id,
          extraExcludeAllergens: args.extra_exclude_allergens,
        });
        return okResult(res as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  // 4. view_cart
  server.registerTool(
    'view_cart',
    {
      title: 'View Cart',
      description: 'Return the current user cart contents, total in rupees, ETA, and budget status.',
      inputSchema: z.object({}),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async () => {
      try {
        const res = await service.viewCart(userId);
        return okResult(res as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  // 5. preview_order
  server.registerTool(
    'preview_order',
    {
      title: 'Preview Order',
      description:
        'Re-checks diet, allergens, open status, prices, city, and budget. Creates a single-use, 5-minute confirmation_id bound to this exact cart, total, and address. Always show the preview to the user before placing.',
      inputSchema: z.object({
        budget_rupees: z
          .number()
          .int()
          .positive()
          .optional()
          .describe('Optional hard budget cap in rupees (overrides profile default)'),
        extra_exclude_allergens: z.array(AllergenSchema).optional(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    async (args) => {
      try {
        const res = await service.previewOrder(userId, {
          budgetRupees: args.budget_rupees,
          extraExcludeAllergens: args.extra_exclude_allergens,
        });
        return okResult(res as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  // 6. place_order
  server.registerTool(
    'place_order',
    {
      title: 'Place Order',
      description:
        'Atomically consumes a valid confirmation_id from preview_order and creates the order. Re-verifies diet, allergens, open status, prices, city, and budget. Orders over ₹2,000 require confirm_high_value: true.',
      inputSchema: z.object({
        confirmation_id: z
          .string()
          .min(1)
          .describe('Single-use confirmation_id returned by preview_order'),
        confirm_high_value: z
          .boolean()
          .optional()
          .describe('Must be true for orders strictly over ₹2,000 after separate user confirmation'),
        budget_rupees: z.number().int().positive().optional(),
        extra_exclude_allergens: z.array(AllergenSchema).optional(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
      },
    },
    async (args) => {
      try {
        const res = await service.placeOrder(userId, {
          confirmationId: args.confirmation_id,
          confirmHighValue: args.confirm_high_value,
          budgetRupees: args.budget_rupees,
          extraExcludeAllergens: args.extra_exclude_allergens,
        });
        return okResult(res as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  // 7. track_order
  server.registerTool(
    'track_order',
    {
      title: 'Track Order',
      description: 'Get live timestamp-derived order status and timeline for one of the user orders.',
      inputSchema: z.object({
        order_id: z.string().min(1).describe('Order ID returned by place_order'),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async (args) => {
      try {
        const res = await service.trackOrder(userId, args.order_id);
        return okResult(res as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  // 8. cancel_order
  server.registerTool(
    'cancel_order',
    {
      title: 'Cancel Order',
      description: 'Cancel an order ONLY if its current status is PLACED or ACCEPTED.',
      inputSchema: z.object({
        order_id: z.string().min(1).describe('Order ID to cancel'),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
      },
    },
    async (args) => {
      try {
        const res = await service.cancelOrder(userId, args.order_id);
        return okResult(res as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  // Keep VegTypeSchema referenced cleanly if needed for exports
  void VegTypeSchema;

  return server;
}
