const HOURS_REGEX = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/;

export interface ParsedOpenHours {
  startMinutes: number;
  endMinutes: number;
  crossesMidnight: boolean;
}

export function parseOpenHours(openHours: string): ParsedOpenHours | null {
  const match = HOURS_REGEX.exec(openHours.trim());
  if (!match) return null;
  const [, sh, sm, eh, em] = match;
  const startH = Number(sh);
  const startM = Number(sm);
  const endH = Number(eh);
  const endM = Number(em);
  if (
    startH > 23 ||
    startM > 59 ||
    endH > 24 ||
    endM > 59 ||
    (endH === 24 && endM > 0)
  ) {
    return null;
  }
  const startMinutes = startH * 60 + startM;
  const endMinutes = endH * 60 + endM;
  return {
    startMinutes,
    endMinutes,
    crossesMidnight: endMinutes < startMinutes,
  };
}

/**
 * Returns minutes since midnight (0-1439) in Asia/Kolkata timezone.
 */
export function getKolkataMinutesSinceMidnight(now: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  const normalizedHour = hour === 24 ? 0 : hour;
  return normalizedHour * 60 + minute;
}

/**
 * Evaluates whether `now` (in Asia/Kolkata) falls inside `openHours`.
 * Handles overnight ranges like "18:00-02:00".
 */
export function isWithinOpenHours(
  openHours: string,
  now: Date = new Date()
): boolean {
  const parsed = parseOpenHours(openHours);
  if (!parsed) return false;
  const current = getKolkataMinutesSinceMidnight(now);

  if (parsed.startMinutes === parsed.endMinutes) {
    // e.g. "00:00-00:00" treated as 24h open
    return true;
  }
  if (!parsed.crossesMidnight) {
    return current >= parsed.startMinutes && current < parsed.endMinutes;
  }
  // Overnight window: e.g. 18:00-02:00 -> open if >= 18:00 OR < 02:00
  return current >= parsed.startMinutes || current < parsed.endMinutes;
}

export function shouldEnforceOpenHours(): boolean {
  return process.env.ENFORCE_OPEN_HOURS?.toLowerCase() === 'true';
}

/**
 * Enforces the closed rule:
 * - `isOpen === false` is ALWAYS rejected.
 * - `openHours` is checked when ENFORCE_OPEN_HOURS=true (or explicit override in tests).
 */
export function checkRestaurantOpen(
  restaurant: { isOpen: boolean; openHours: string },
  options?: { now?: Date; enforceOpenHours?: boolean }
): { open: boolean; reason?: string } {
  if (!restaurant.isOpen) {
    return { open: false, reason: 'Restaurant is currently closed.' };
  }
  const enforce = options?.enforceOpenHours ?? shouldEnforceOpenHours();
  if (enforce && !isWithinOpenHours(restaurant.openHours, options?.now)) {
    return {
      open: false,
      reason: `Restaurant is outside its open hours (${restaurant.openHours} IST).`,
    };
  }
  return { open: true };
}
