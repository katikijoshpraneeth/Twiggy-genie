import { createMcpHandler } from '@modelcontextprotocol/server';
import { verifyBearerFromRequest } from '@/lib/auth/bearer';
import { getCommerceService } from '@/lib/commerce/runtime';
import { createTwiggyMcpServer } from '@/lib/mcp/server';

export const dynamic = 'force-dynamic';

async function handleMcpRequest(req: Request): Promise<Response> {
  const userId = await verifyBearerFromRequest(req);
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
  const handler = createMcpHandler(() => createTwiggyMcpServer(service, userId));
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
