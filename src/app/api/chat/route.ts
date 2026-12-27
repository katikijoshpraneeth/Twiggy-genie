import { experimental_createMCPClient } from '@ai-sdk/mcp';
import { stepCountIs, streamText, type ToolSet } from 'ai';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db';
import { confirmations, profiles } from '@/db/schema';
import { createMcpTokenForUser, revokeMcpTokenById } from '@/lib/auth/bearer';
import { getSessionUserId } from '@/lib/auth/session';
import { getCommerceService } from '@/lib/commerce/runtime';
import { sha256Hex } from '@/lib/commerce/safety';
import { checkHumanYesGate, type PendingPreviewState } from '@/lib/genie/human-gate';
import { buildGenieSystemPrompt } from '@/lib/genie/system-prompt';
import { isRateLimitError, resolveFallbackLlmModel, resolveLlmModel } from '@/lib/llm';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const ChatRequestSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().min(1).max(4000),
      })
    )
    .min(1)
    .max(40),
  pendingPreview: z
    .object({
      confirmationId: z.string().min(1),
      totalRupees: z.number().int().nonnegative(),
      requiresHighValueConfirmation: z.boolean(),
      highValueAcknowledged: z.boolean(),
      shownInTurnIndex: z.number().int().nonnegative(),
    })
    .nullable()
    .optional(),
});

function parseToolOutputObject(result: unknown): Record<string, unknown> | null {
  if (!result || typeof result !== 'object') return null;
  const r = result as {
    structuredContent?: unknown;
    content?: Array<{ type?: string; text?: string }>;
  };
  if (r.structuredContent && typeof r.structuredContent === 'object') {
    return r.structuredContent as Record<string, unknown>;
  }
  const textPart = r.content?.find((p) => p?.type === 'text' && typeof p.text === 'string');
  if (textPart?.text) {
    try {
      const parsed = JSON.parse(textPart.text) as unknown;
      if (parsed && typeof parsed === 'object') {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return result as Record<string, unknown>;
}

function resolveMcpBaseUrl(req: Request): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured.replace(/\/$/, '');
  }
  return new URL(req.url).origin.replace(/\/$/, '');
}

export async function POST(req: Request) {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const parsed = ChatRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid chat request.', details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const db = getDb();
  const profileRows = await db
    .select()
    .from(profiles)
    .where(eq(profiles.userId, userId))
    .limit(1);
  const profile = profileRows[0];
  if (!profile) {
    return NextResponse.json({ error: 'User profile not found.' }, { status: 404 });
  }

  const service = getCommerceService();
  let usualSuggestion = null;
  try {
    usualSuggestion = await service.getUsualSuggestion(userId);
  } catch {
    // Non-blocking suggestion lookup
  }

  const systemPrompt = buildGenieSystemPrompt({
    city: profile.city,
    diet: profile.diet,
    allergens: profile.allergens,
    defaultBudgetRupees: profile.defaultBudgetRupees,
    usualSuggestion,
  });

  const turnStartTime = new Date();
  const userMessages = parsed.data.messages;
  const currentTurnIndex = userMessages.filter((m) => m.role === 'user').length;
  const latestUserMessage =
    [...userMessages].reverse().find((m) => m.role === 'user')?.content ?? '';

  // Mutable per-turn state to enforce the human-yes gate in code
  let activePreview: PendingPreviewState | null = parsed.data.pendingPreview ?? null;
  const createdThisTurn = new Set<string>();

  // Create a short-lived MCP Bearer token strictly scoped to this authenticated user
  const tempToken = await createMcpTokenForUser(userId, 'Genie chat session');
  const mcpUrl = `${resolveMcpBaseUrl(req)}/mcp`;

  let mcpClient: Awaited<ReturnType<typeof experimental_createMCPClient>> | null = null;
  let cleanedUp = false;

  const cleanup = async () => {
    if (cleanedUp) return;
    cleanedUp = true;
    try {
      await mcpClient?.close();
    } catch {
      // Ignore transport close errors
    }
    await revokeMcpTokenById(tempToken.id);
  };

  try {
    mcpClient = await experimental_createMCPClient({
      transport: {
        type: 'http',
        url: mcpUrl,
        headers: {
          Authorization: `Bearer ${tempToken.token}`,
        },
      },
    });

    const rawTools = (await mcpClient.tools()) as Record<string, unknown>;
    const guardedTools: Record<string, unknown> = { ...rawTools };

    // Wrap preview_order so any preview generated this turn is recorded at currentTurnIndex
    const rawPreviewTool = rawTools.preview_order as
      | { execute?: (args: unknown, options: unknown) => Promise<unknown> }
      | undefined;
    if (rawPreviewTool && typeof rawPreviewTool.execute === 'function') {
      const originalExecute = rawPreviewTool.execute.bind(rawPreviewTool);
      guardedTools.preview_order = {
        ...rawPreviewTool,
        execute: async (args: unknown, options: unknown) => {
          const result = await originalExecute(args, options);
          const data = parseToolOutputObject(result);
          if (data && typeof data.confirmation_id === 'string') {
            createdThisTurn.add(data.confirmation_id);
            activePreview = {
              confirmationId: data.confirmation_id,
              totalRupees:
                typeof data.total_rupees === 'number' ? Math.round(data.total_rupees) : 0,
              requiresHighValueConfirmation: Boolean(data.requires_high_value_confirmation),
              highValueAcknowledged: false,
              shownInTurnIndex: currentTurnIndex,
            };
          }
          return result;
        },
      };
    }

    // Wrap place_order with the code-enforced human-yes gate
    const rawPlaceTool = rawTools.place_order as
      | { execute?: (args: unknown, options: unknown) => Promise<unknown> }
      | undefined;
    if (rawPlaceTool && typeof rawPlaceTool.execute === 'function') {
      const originalExecute = rawPlaceTool.execute.bind(rawPlaceTool);
      guardedTools.place_order = {
        ...rawPlaceTool,
        execute: async (args: unknown, options: unknown) => {
          const a = (args && typeof args === 'object' ? args : {}) as {
            confirmation_id?: string;
            confirm_high_value?: boolean;
          };

          const requestedId = typeof a.confirmation_id === 'string' ? a.confirmation_id : '';
          let gatePreview: PendingPreviewState | null = activePreview;

          // If the UI didn't forward pendingPreview (e.g. preview created in an earlier chat turn),
          // verify against the hashed confirmation row in Postgres — strictly requiring createdAt < turnStartTime.
          if (!gatePreview && requestedId && !createdThisTurn.has(requestedId)) {
            const rows = await db
              .select({
                totalRupees: confirmations.totalRupees,
                requiresHighValueConfirmation: confirmations.requiresHighValueConfirmation,
                createdAt: confirmations.createdAt,
              })
              .from(confirmations)
              .where(
                and(
                  eq(confirmations.tokenHash, sha256Hex(requestedId.trim())),
                  eq(confirmations.userId, userId),
                  isNull(confirmations.consumedAt),
                  gt(confirmations.expiresAt, new Date())
                )
              )
              .limit(1);
            const row = rows[0];
            if (row && row.createdAt.getTime() < turnStartTime.getTime()) {
              gatePreview = {
                confirmationId: requestedId,
                totalRupees: row.totalRupees,
                requiresHighValueConfirmation: row.requiresHighValueConfirmation,
                highValueAcknowledged: false,
                shownInTurnIndex: Math.max(0, currentTurnIndex - 1),
              };
            }
          }

          const gate = checkHumanYesGate({
            pendingPreview: gatePreview,
            currentTurnIndex,
            latestUserMessage,
            requestedConfirmationId: requestedId,
            requestedHighValueFlag: a.confirm_high_value,
          });

          if (!gate.allowed) {
            // If this is the first yes for a high-value order, mark it acknowledged for the NEXT turn
            if (
              gate.code === 'HIGH_VALUE_SECOND_YES_REQUIRED' &&
              activePreview &&
              !activePreview.highValueAcknowledged
            ) {
              activePreview = { ...activePreview, highValueAcknowledged: true };
            }
            const payload = {
              code: gate.code ?? 'HUMAN_YES_REQUIRED',
              message: gate.reason ?? 'Explicit user confirmation is required before placing.',
              next_step: 'Present the order summary clearly and wait for user approval.',
            };
            return {
              isError: true,
              content: [{ type: 'text', text: JSON.stringify(payload) }],
            };
          }

          return originalExecute(args, options);
        },
      };
    }

    const primaryModel = resolveLlmModel();
    const runStream = (resolved: ReturnType<typeof resolveLlmModel>) =>
      streamText({
        model: resolved.model,
        system: systemPrompt,
        messages: userMessages,
        tools: guardedTools as ToolSet,
        stopWhen: stepCountIs(8),
        onFinish: async () => {
          await cleanup();
        },
        onError: async () => {
          await cleanup();
        },
      });

    let result;
    try {
      result = runStream(primaryModel);
    } catch (err) {
      if (isRateLimitError(err)) {
        const fallback = resolveFallbackLlmModel(primaryModel.provider);
        if (fallback) {
          result = runStream(fallback);
        } else {
          await cleanup();
          return NextResponse.json(
            {
              error:
                'Genie is temporarily rate-limited by the AI provider. Please wait a few seconds and try again.',
            },
            { status: 429 }
          );
        }
      } else {
        throw err;
      }
    }

    return result.toTextStreamResponse({
      headers: {
        'Cache-Control': 'no-cache, no-transform',
        'X-Accel-Buffering': 'no',
      },
    });
  } catch (err) {
    await cleanup();
    if (isRateLimitError(err)) {
      return NextResponse.json(
        {
          error:
            'Genie is temporarily rate-limited by the AI provider. Please wait a few seconds and try again.',
        },
        { status: 429 }
      );
    }
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : 'Unable to process chat request.',
      },
      { status: 500 }
    );
  }
}
