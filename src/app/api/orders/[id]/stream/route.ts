import { getSessionUserId } from '@/lib/auth/session';
import { getCommerceService } from '@/lib/commerce/runtime';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const userId = await getSessionUserId();
  if (!userId) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const { id } = await context.params;
  const service = getCommerceService();
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (payload: unknown) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
      };

      let closed = false;
      req.signal.addEventListener('abort', () => {
        closed = true;
      });

      let lastStatus = '';
      for (let tick = 0; tick < 120 && !closed; tick += 1) {
        try {
          const order = await service.trackOrder(userId, id);
          if (order.status !== lastStatus) {
            lastStatus = order.status;
            send(order);
          }
          if (order.status === 'DELIVERED' || order.status === 'CANCELLED') {
            break;
          }
        } catch (err) {
          send({
            error: err instanceof Error ? err.message : 'Unable to track order.',
          });
          break;
        }
        await new Promise((r) => setTimeout(r, 2000));
      }

      if (!closed) {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
