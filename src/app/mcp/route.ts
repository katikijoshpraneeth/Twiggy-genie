import { createMcpHandler } from '@modelcontextprotocol/server';
import { verifyBearerFromRequest } from '@/lib/auth/bearer';
import { getCommerceService } from '@/lib/commerce/runtime';
import { createTwiggyMcpServer } from '@/lib/mcp/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function handleMcpRequest(req: Request): Promise<Response> {
  let userId: string | null = null;
  try {
    userId = await verifyBearerFromRequest(req);
  } catch (err) {
    return new Response(
      JSON.stringify({
        error: 'internal_error',
        message: err instanceof Error ? err.message : 'Authentication check failed.',
      }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }

  if (!userId) {
    return new Response(
      JSON.stringify({
        error: 'unauthorized',
        message: 'Missing or invalid Authorization: Bearer <token> header.',
      }),
      {
        status: 401,
        headers: {
          'Content-Type': 'application/json',
          'WWW-Authenticate': 'Bearer realm="twiggy-mcp"',
        },
      }
    );
  }

  const service = getCommerceService();
  // Serves modern (2026-07-28) Streamable HTTP and falls back statelessly for 2025 clients.
  const handler = createMcpHandler(() => createTwiggyMcpServer(service, userId), {
    legacy: 'stateless',
  });
  return handler.fetch(req);
}

export async function POST(req: Request) {
  return handleMcpRequest(req);
}

export async function GET(req: Request) {
  return handleMcpRequest(req);
}

export async function DELETE(req: Request) {
  return handleMcpRequest(req);
}
