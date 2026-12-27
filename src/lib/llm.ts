import { google } from '@ai-sdk/google';
import { groq } from '@ai-sdk/groq';

export type LlmProviderName = 'google' | 'groq';

export interface ResolvedModel {
  provider: LlmProviderName;
  modelId: string;
  model: ReturnType<typeof google> | ReturnType<typeof groq>;
}

/**
 * Default verified model IDs (checked against live provider APIs on 2026-12-27):
 * - google: gemini-2.5-flash (fast, reliable tool calling)
 * - groq: openai/gpt-oss-120b (available on Groq key; override via LLM_MODEL)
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
    const modelId =
      override?.modelId ||
      (providerRaw === 'groq' ? process.env.LLM_MODEL : undefined) ||
      'openai/gpt-oss-120b';
    return { provider, modelId, model: groq(modelId) };
  }

  const modelId = override?.modelId || process.env.LLM_MODEL || 'gemini-2.5-flash';
  return { provider, modelId, model: google(modelId) };
}

/**
 * Returns the fallback model if the other provider's API key is configured.
 */
export function resolveFallbackLlmModel(primary: LlmProviderName): ResolvedModel | null {
  if (primary === 'google' && process.env.GROQ_API_KEY) {
    return resolveLlmModel({ provider: 'groq', modelId: 'openai/gpt-oss-120b' });
  }
  if (primary === 'groq' && process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    return resolveLlmModel({ provider: 'google', modelId: 'gemini-2.5-flash' });
  }
  return null;
}

/**
 * Detects whether an error is a rate limit (HTTP 429 / quota) from Gemini or Groq.
 */
export function isRateLimitError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { statusCode?: number; status?: number; message?: string };
  if (e.statusCode === 429 || e.status === 429) return true;
  const msg = (e.message ?? '').toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('rate limit') ||
    msg.includes('quota') ||
    msg.includes('resource_exhausted')
  );
}
