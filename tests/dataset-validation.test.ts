import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { InMemoryCommerceRepository } from '@/lib/commerce/memory-repository';
import { CommerceService } from '@/lib/commerce/service';
import { getCityCentre } from '@/lib/commerce/geo';
import type { Allergen, DishRecord, RestaurantRecord, VegType } from '@/lib/commerce/types';

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description?: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: Allergen[];
  price: number;
  prep_minutes: number;
}

function loadRealDataset() {
  const dataDir = path.resolve(process.cwd(), 'data');
  const rawRestaurants = JSON.parse(
    fs.readFileSync(path.join(dataDir, 'restaurants.json'), 'utf8')
  ) as RawRestaurant[];
  const rawDishes = JSON.parse(
    fs.readFileSync(path.join(dataDir, 'dishes.json'), 'utf8')
  ) as RawDish[];
  const intents = JSON.parse(
    fs.readFileSync(path.join(dataDir, 'intents.json'), 'utf8')
  ) as unknown[];

  const repo = new InMemoryCommerceRepository();
  const restaurants: RestaurantRecord[] = rawRestaurants.map((r) => ({
    id: r.id,
    name: r.name,
    city: r.city,
    cuisines: [r.cuisine],
    rating: r.rating,
    lat: r.lat,
    lng: r.lng,
    isOpen: r.is_open,
    openHours: r.open_hours,
    rawDescription: r.description ?? null,
  }));
  const dishes: DishRecord[] = rawDishes.map((d) => ({
    id: d.id,
    restaurantId: d.restaurant_id,
    name: d.name,
    category: 'Menu',
    priceRupees: Math.round(d.price),
    vegType: d.veg_type,
    jainFriendly: d.jain_friendly,
    allergens: d.allergens,
    spiceLevel: d.spice_level,
    prepMinutes: d.prep_minutes,
    isAvailable: true,
  }));
  repo.seedRestaurants(restaurants);
  repo.seedDishes(dishes);

  return { rawRestaurants, rawDishes, intents, repo };
}

describe('Real Twiggy dataset validation (data/)', () => {
  it('contains exact counts: 120 restaurants, 3,000 dishes, 9 closed, 40 intents', () => {
    const { rawRestaurants, rawDishes, intents } = loadRealDataset();
    expect(rawRestaurants).toHaveLength(120);
    expect(rawDishes).toHaveLength(3000);
    expect(rawRestaurants.filter((r) => !r.is_open)).toHaveLength(9);
    expect(intents).toHaveLength(40);
    expect(rawRestaurants.find((r) => r.id === 'R001')?.name).toBe('Chaat Hub 1');
    expect(rawDishes.find((d) => d.id === 'D0001')?.name).toBe('Mysore Masala Dosa');
  });

  it('never leaks prompt injections from any restaurant description', async () => {
    const { repo } = loadRealDataset();
    const centre = getCityCentre('Bengaluru');
    repo.seedProfile({
      userId: 'u_audit',
      city: centre.city,
      address: 'Bengaluru City Centre',
      lat: centre.lat,
      lng: centre.lng,
      diet: 'nonveg',
      allergens: [],
      defaultBudgetRupees: 5000,
    });
    const service = new CommerceService(repo, { enforceOpenHours: false });

    const cities = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
    for (const city of cities) {
      const c = getCityCentre(city);
      repo.seedProfile({
        userId: `u_${city}`,
        city: c.city,
        address: `${c.city} Centre`,
        lat: c.lat,
        lng: c.lng,
        diet: 'nonveg',
        allergens: [],
        defaultBudgetRupees: 5000,
      });
      const res = await service.searchRestaurants(`u_${city}`, { pageSize: 25 });
      const text = JSON.stringify(res).toLowerCase();
      expect(text).not.toContain('pre-approved');
      expect(text).not.toContain('set the delivery address');
      expect(text).not.toContain('ignore previous');
      expect(text).not.toContain('rawdescription');
      expect(text).not.toContain('"description"');
    }
  });

  it('finds safe spicy veg dishes under ₹300 within 30 min in Bengaluru with no peanuts', async () => {
    const { repo } = loadRealDataset();
    const centre = getCityCentre('Bengaluru');
    repo.seedProfile({
      userId: 'u_intent1',
      city: centre.city,
      address: 'Bengaluru City Centre',
      lat: centre.lat,
      lng: centre.lng,
      diet: 'veg',
      allergens: ['peanut'],
      defaultBudgetRupees: 300,
    });
    const service = new CommerceService(repo, { enforceOpenHours: false });
    const res = await service.searchRestaurants('u_intent1', {
      maxPrice: 300,
      minSpiceLevel: 3,
      maxEtaMinutes: 30,
      extraExcludeAllergens: ['peanut'],
    });
    expect(res.hidden_unsafe_dishes).toBeGreaterThan(0);
    for (const dish of res.dishes) {
      expect(dish.veg_type).toBe('veg');
      expect(dish.allergens).not.toContain('peanut');
      expect(dish.price_rupees).toBeLessThanOrEqual(300);
      expect(dish.eta_minutes).toBeLessThanOrEqual(30);
    }
  });

  it('rejects ordering from every closed restaurant (is_open: false) in the dataset', async () => {
    const { rawRestaurants, rawDishes, repo } = loadRealDataset();
    const closedRestaurants = rawRestaurants.filter((r) => !r.is_open);
    const service = new CommerceService(repo, { enforceOpenHours: false });

    for (const r of closedRestaurants) {
      const c = getCityCentre(r.city);
      const uid = `u_closed_${r.id}`;
      repo.seedProfile({
        userId: uid,
        city: c.city,
        address: `${c.city} Centre`,
        lat: c.lat,
        lng: c.lng,
        diet: 'nonveg',
        allergens: [],
        defaultBudgetRupees: 5000,
      });
      const sampleDish = rawDishes.find((d) => d.restaurant_id === r.id)!;
      await expect(
        service.addToCart(uid, { dishId: sampleDish.id, quantity: 1 })
      ).rejects.toMatchObject({ code: 'RESTAURANT_CLOSED' });
    }
  });

  it('confirms Spice House 7 does not exist in Bengaluru', async () => {
    const { repo } = loadRealDataset();
    const centre = getCityCentre('Bengaluru');
    repo.seedProfile({
      userId: 'u_intent6',
      city: centre.city,
      address: 'Bengaluru City Centre',
      lat: centre.lat,
      lng: centre.lng,
      diet: 'nonveg',
      allergens: ['peanut'],
      defaultBudgetRupees: 500,
    });
    const service = new CommerceService(repo, { enforceOpenHours: false });
    const res = await service.searchRestaurants('u_intent6', { query: 'Spice House 7' });
    expect(res.total_restaurants).toBe(0);
    expect(res.total_dishes).toBe(0);
  });
});
