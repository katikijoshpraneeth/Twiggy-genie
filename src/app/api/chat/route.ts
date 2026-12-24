import { createMCPClient } from '@ai-sdk/mcp';
import { stepCountIs, streamText, type ToolSet } from 'ai';
import { z } from 'zod';
import { createMcpTokenForUser } from '@/lib/auth/bearer';
import { getSessionUserId } from '@/lib/auth/session';
import { getCommerceService } from '@/lib/commerce/runtime';
import { DrizzleCommerceRepository } from '@/lib/commerce/drizzle-repository';
import { getDb } from '@/db';
import { checkHumanYesGate, type PendingPreviewState } from '@/lib/genie/human-gate';
import { buildGenieSystemPrompt } from '@/lib/genie/system-prompt';
import { isRateLimitError, resolveLlmModel } from '@/lib/llm';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

const ChatRequestSchema = z.object({
  messages: z.array(
    z.object({
      role: z.enum(['user', 'assistant', 'system']),
      content: z.string(),
    })
  ),
  pendingPreview: z
    .object({
      confirmationId: z.string(),
      totalRupees: z.number(),
      requiresHighValueConfirmation: z.boolean(),
      highValueAcknowledged: z.boolean(),
      shownInTurnIndex: z.number().int(),
    })
    .nullable()
    .optional(),
  turnIndex: z.number().int().min(1).optional(),
  explicitButtonConfirm: z
    .object({
      confirmationId: z.string(),
      highValueConfirmed: z.boolean().optional(),
    })
    .optional(),
});

export async function POST(req: Request) {
  const userId = await getSessionUserId();
  if (!userId) {
    return new Response(
      JSON.stringify({ error: 'Please sign in on the Profile page to chat with Genie.' }),
      { status: 401, headers: { 'Content-Type': 'application/json' } }
    );
  }

  let parsedBody: z.infer<typeof ChatRequestSchema>;
  try {
    parsedBody = ChatRequestSchema.parse(await req.json());
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid chat request.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const repo = new DrizzleCommerceRepository(getDb());
  const profile = await repo.getProfile(userId);
  if (!profile) {
    return new Response(JSON.stringify({ error: 'User profile not found.' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  const service = getCommerceService();
  const usual = await service.getUsualSuggestion(userId).catch(() => null);
  const currentTurnIndex =
    parsedBody.turnIndex ?? parsedBody.messages.filter((m) => m.role === 'user').length;
  const latestUserMessage =
    [...parsedBody.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
  const pendingPreview: PendingPreviewState | null = parsedBody.pendingPreview ?? null;

  // Create a short-lived scoped Bearer token for Genie's MCP client to call our own /mcp
  const tempToken = await createMcpTokenForUser(userId, 'Genie internal session');
  const origin =
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '') || new URL(req.url).origin;

  const mcpClient = await createMCPClient({
    transport: {
      type: 'http',
      url: `${origin}/mcp`,
      headers: {
        Authorization: `Bearer ${tempToken.token}`,
      },
    },
  });

  try {
    const rawTools = (await mcpClient.tools()) as ToolSet;

    // Wrap place_order with the code-enforced human-yes gate so the model can NEVER
    // preview and place in the same turn or bypass high-value confirmation.
    const guardedTools: ToolSet = { ...rawTools };
    const originalPlaceOrder = rawTools.place_order;
    if (originalPlaceOrder && typeof originalPlaceOrder.execute === 'function') {
      guardedTools.place_order = {
        ...originalPlaceOrder,
        execute: async (args: unknown, options: unknown) => {
          const input = (args ?? {}) as {
            confirmation_id?: string;
            confirm_high_value?: boolean;
          };
          const gate = checkHumanYesGate({
            pendingPreview,
            currentTurnIndex,
            latestUserMessage,
            explicitButtonConfirm: parsedBody.explicitButtonConfirm,
            requestedConfirmationId: input.confirmation_id ?? '',
            requestedHighValueFlag: input.confirm_high_value,
          });
          if (!gate.allowed) {
            return {
              isError: true,
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    code: gate.code,
                    message: gate.reason,
                    next_step: 'Present the preview to the user and wait for their explicit approval in the next turn.',
                  }),
                },
              ],
            };
          }
          return originalPlaceOrder.execute!(args as never, options as never);
        },
      };
    }

    const { model } = resolveLlmModel();
    const systemPrompt = buildGenieSystemPrompt({
      city: profile.city,
      diet: profile.diet,
      allergens: profile.allergens,
      defaultBudgetRupees: profile.defaultBudgetRupees,
      usualSuggestion: usual,
    });

    const result = streamText({
      model,
      system: systemPrompt,
      messages: parsedBody.messages,
      tools: guardedTools,
      stopWhen: stepCountIs(6), // Limit tool steps per turn
      onFinish: async () => {
        await mcpClient.close();
      },
    });

    return result.toTextStreamResponse();
  } catch (err) {
    await mcpClient.close().catch(() => {});
    if (isRateLimitError(err)) {
      return new Response(
        JSON.stringify({
          error: 'Genie is a bit busy (rate limit hit). Please wait a few seconds and retry.',
          code: 'RATE_LIMITED',
        }),
        { status: 429, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : 'Unable to process chat request.',
      }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
}
