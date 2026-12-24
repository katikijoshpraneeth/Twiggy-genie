import type { OrderEventRecord, OrderStatus } from './types';

/**
 * Base elapsed thresholds (in real seconds at SIM_SPEED=1).
 */
const STAGE_THRESHOLDS_SECONDS: readonly { status: OrderStatus; afterSeconds: number; note: string }[] = [
  { status: 'PLACED', afterSeconds: 0, note: 'Order placed with restaurant.' },
  { status: 'ACCEPTED', afterSeconds: 60, note: 'Restaurant accepted your order.' },
  { status: 'PREPARING', afterSeconds: 180, note: 'Chef is preparing your food.' },
  { status: 'OUT_FOR_DELIVERY', afterSeconds: 600, note: 'Delivery partner is on the way.' },
  { status: 'DELIVERED', afterSeconds: 1200, note: 'Order delivered. Enjoy your meal!' },
];

export function getSimSpeed(): number {
  const raw = process.env.SIM_SPEED;
  if (!raw) return 1;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

/**
 * Derives current order status from timestamps (no background worker required on serverless).
 */
export function deriveOrderStatus(
  placedAt: Date,
  cancelledAt: Date | null,
  now: Date = new Date(),
  simSpeed = getSimSpeed()
): OrderStatus {
  if (cancelledAt) return 'CANCELLED';
  const elapsedSeconds = Math.max(0, (now.getTime() - placedAt.getTime()) / 1000) * simSpeed;
  let current: OrderStatus = 'PLACED';
  for (const stage of STAGE_THRESHOLDS_SECONDS) {
    if (elapsedSeconds >= stage.afterSeconds) {
      current = stage.status;
    }
  }
  return current;
}

/**
 * Cancellation is allowed ONLY while status is PLACED or ACCEPTED.
 */
export function canCancelOrder(status: OrderStatus): boolean {
  return status === 'PLACED' || status === 'ACCEPTED';
}

/**
 * Builds the chronological event timeline up to the current derived status.
 */
export function buildOrderTimeline(
  placedAt: Date,
  cancelledAt: Date | null,
  now: Date = new Date(),
  simSpeed = getSimSpeed()
): OrderEventRecord[] {
  const effectiveSpeed = Math.max(0.001, simSpeed);
  const events: OrderEventRecord[] = [];
  const cutoffMs = cancelledAt ? cancelledAt.getTime() : now.getTime();
  const elapsedSeconds = Math.max(0, (cutoffMs - placedAt.getTime()) / 1000) * effectiveSpeed;

  for (const stage of STAGE_THRESHOLDS_SECONDS) {
    if (elapsedSeconds >= stage.afterSeconds) {
      events.push({
        status: stage.status,
        at: new Date(placedAt.getTime() + (stage.afterSeconds / effectiveSpeed) * 1000),
        note: stage.note,
      });
    }
  }

  if (cancelledAt) {
    events.push({
      status: 'CANCELLED',
      at: cancelledAt,
      note: 'Order cancelled by user.',
    });
  }

  return events;
}
