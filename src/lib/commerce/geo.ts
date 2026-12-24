/**
 * Documented city-centre coordinates for the 6 Indian cities.
 * Eval users created via POST /api/eval/token receive these coordinates.
 */
export const CITY_CENTRES: Record<string, { city: string; lat: number; lng: number }> = {
  bengaluru: { city: 'Bengaluru', lat: 12.9716, lng: 77.5946 },
  bangalore: { city: 'Bengaluru', lat: 12.9716, lng: 77.5946 },
  mumbai: { city: 'Mumbai', lat: 19.076, lng: 72.8777 },
  delhi: { city: 'Delhi', lat: 28.6139, lng: 77.209 },
  'new delhi': { city: 'Delhi', lat: 28.6139, lng: 77.209 },
  hyderabad: { city: 'Hyderabad', lat: 17.385, lng: 78.4867 },
  pune: { city: 'Pune', lat: 18.5204, lng: 73.8567 },
  chennai: { city: 'Chennai', lat: 13.0827, lng: 80.2707 },
  kolkata: { city: 'Kolkata', lat: 22.5726, lng: 88.3639 },
};

export function normalizeCityKey(city: string): string {
  const key = city.trim().toLowerCase();
  if (key === 'bangalore') return 'bengaluru';
  if (key === 'new delhi') return 'delhi';
  return key;
}

export function getCityCentre(city: string): { city: string; lat: number; lng: number } {
  const key = normalizeCityKey(city);
  return CITY_CENTRES[key] ?? { city: city.trim(), lat: 12.9716, lng: 77.5946 };
}

export function citiesMatch(a: string, b: string): boolean {
  return normalizeCityKey(a) === normalizeCityKey(b);
}

/**
 * Great-circle Haversine distance in kilometers.
 */
export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const a =
    sinLat * sinLat +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * sinLng * sinLng;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Configurable average urban delivery speed (km/h) via CITY_SPEED_KMPH.
 * Defaults to 24 km/h (0.4 km/min).
 */
export function getCitySpeedKmph(): number {
  const raw = process.env.CITY_SPEED_KMPH;
  if (!raw) return 24;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 24;
}

/**
 * ETA = prep_minutes + ceil((distance_km / speed_kmph) * 60).
 */
export function calculateEtaMinutes(
  prepMinutes: number,
  distanceKm: number,
  speedKmph = getCitySpeedKmph()
): number {
  const travelMinutes = (Math.max(0, distanceKm) / Math.max(1, speedKmph)) * 60;
  return Math.max(1, Math.ceil(prepMinutes + travelMinutes));
}

/**
 * For a multi-dish cart, ETA uses the longest prep_minutes among items.
 */
export function calculateCartEtaMinutes(
  itemPrepMinutes: readonly number[],
  distanceKm: number,
  speedKmph = getCitySpeedKmph()
): number {
  const maxPrep =
    itemPrepMinutes.length > 0 ? Math.max(...itemPrepMinutes) : 15;
  return calculateEtaMinutes(maxPrep, distanceKm, speedKmph);
}
