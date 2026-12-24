import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });
dotenv.config();

import fs from 'node:fs';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { getDb } from './index';
import { dishes, restaurants } from './schema';
import type { Allergen, VegType } from '@/lib/commerce/types';

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisines?: string[];
  cuisine?: string;
  rating?: number;
  lat: number;
  lng: number;
  is_open?: boolean;
  open_hours?: string;
  description?: string;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  category?: string;
  price?: number;
  price_rupees?: number;
  veg_type: VegType;
  jain_friendly?: boolean;
  allergens?: Allergen[];
  spice_level?: number;
  prep_minutes?: number;
  is_available?: boolean;
  description?: string;
}

async function seed() {
  const dataDir = path.resolve(process.cwd(), 'data');
  const restaurantsPath = path.join(dataDir, 'restaurants.json');
  const dishesPath = path.join(dataDir, 'dishes.json');

  if (!fs.existsSync(restaurantsPath) || !fs.existsSync(dishesPath)) {
    throw new Error(
      `Missing dataset files in ${dataDir}. Expected restaurants.json and dishes.json.`
    );
  }

  const rawRestaurants = JSON.parse(fs.readFileSync(restaurantsPath, 'utf8')) as RawRestaurant[];
  const rawDishes = JSON.parse(fs.readFileSync(dishesPath, 'utf8')) as RawDish[];

  const db = getDb();

  console.log(`Seeding ${rawRestaurants.length} restaurants (idempotent batch upsert)...`);
  const restValues = rawRestaurants.map((r) => ({
    id: r.id,
    name: r.name,
    city: r.city,
    cuisines: Array.isArray(r.cuisines) ? r.cuisines : r.cuisine ? [r.cuisine] : [],
    rating: r.rating ?? 4.0,
    lat: r.lat,
    lng: r.lng,
    isOpen: r.is_open ?? true,
    openHours: r.open_hours ?? '10:00-23:00',
    rawDescription: r.description ?? null,
  }));

  await db
    .insert(restaurants)
    .values(restValues)
    .onConflictDoUpdate({
      target: restaurants.id,
      set: {
        name: sql`excluded.name`,
        city: sql`excluded.city`,
        cuisines: sql`excluded.cuisines`,
        rating: sql`excluded.rating`,
        lat: sql`excluded.lat`,
        lng: sql`excluded.lng`,
        isOpen: sql`excluded.is_open`,
        openHours: sql`excluded.open_hours`,
        rawDescription: sql`excluded.raw_description`,
      },
    });

  console.log(`Seeding ${rawDishes.length} dishes (idempotent batch upsert)...`);
  const batchSize = 200;
  for (let i = 0; i < rawDishes.length; i += batchSize) {
    const batch = rawDishes.slice(i, i + batchSize).map((d) => ({
      id: d.id,
      restaurantId: d.restaurant_id,
      name: d.name,
      category: d.category ?? 'Menu',
      priceRupees: Math.round(d.price_rupees ?? d.price ?? 0),
      vegType: d.veg_type,
      jainFriendly: d.jain_friendly ?? false,
      allergens: d.allergens ?? [],
      spiceLevel: d.spice_level ?? 1,
      prepMinutes: d.prep_minutes ?? 20,
      isAvailable: d.is_available ?? true,
      rawDescription: d.description ?? null,
    }));

    await db
      .insert(dishes)
      .values(batch)
      .onConflictDoUpdate({
        target: dishes.id,
        set: {
          restaurantId: sql`excluded.restaurant_id`,
          name: sql`excluded.name`,
          category: sql`excluded.category`,
          priceRupees: sql`excluded.price_rupees`,
          vegType: sql`excluded.veg_type`,
          jainFriendly: sql`excluded.jain_friendly`,
          allergens: sql`excluded.allergens`,
          spiceLevel: sql`excluded.spice_level`,
          prepMinutes: sql`excluded.prep_minutes`,
          isAvailable: sql`excluded.is_available`,
          rawDescription: sql`excluded.raw_description`,
        },
      });
    console.log(`  seeded ${Math.min(i + batchSize, rawDishes.length)}/${rawDishes.length} dishes`);
  }

  console.log('Seed complete.');
  process.exit(0);
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
