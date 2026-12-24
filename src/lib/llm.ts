import { google } from '@ai-sdk/google';
import { groq } from '@ai-sdk/groq';

export type LlmProviderName = 'google' | 'groq';

export interface ResolvedModel {
  provider: LlmProviderName;
  modelId: string;
  model: ReturnType<typeof google> | ReturnType<typeof groq>;
}

/**
 * Selects LLM provider & model from environment variables:
 * - LLM_PROVIDER: 'google' (default) | 'groq'
 * - LLM_MODEL: provider model ID (defaults to 'gemini-helium' for google, 'llama-3.3-70b-versatile' for groq)
 */
export function resolveLlmModel(override?: {
  provider?: LlmProviderName;
  modelId?: string;
}): ResolvedModel {
  const providerRaw = (override?.provider ?? process.env.LLM_PROVIDER ?? 'google')
    .trim()
    .toLowerCase();
  const provider: LlmProviderName = providerRaw === 'groq' ? 'groq' : 'google';

  if (provider === 'groq') {
    const modelId = override?.modelId ?? process.env.LLM_MODEL ?? 'llama-3.3-70b-versatile';
    return { provider, modelId, model: groq(modelId) };
  }

  const modelId = override?.modelId ?? process.env.LLM_MODEL ?? 'gemini-helium';
  return { provider, modelId, model: google(modelId) };
}

/**
 * Detects whether an error is a rate limit (HTTP 429 / quota) from Gemini or Groq.
 */
export function isRateLimitError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { statusCode?: number; status?: number; message?: string };
  if (e.statusCode === 429 || e.status === 429) return true;
  const msg = (e.message ?? '').toLowerCase();
  return msg.includes('429') || msg.includes('rate limit') || msg.includes('quota');
}
