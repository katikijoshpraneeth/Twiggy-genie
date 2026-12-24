import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionUserId } from '@/lib/auth/session';
import { isCommerceError, toErrorPayload } from '@/lib/commerce/errors';
import { getCommerceService } from '@/lib/commerce/runtime';

const PreviewSchema = z.object({
  budget_rupees: z.number().int().positive().optional(),
  extra_exclude_allergens: z.array(z.string()).optional(),
});

export async function POST(req: Request) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    let parsed = PreviewSchema.parse({});
    try {
      const json = (await req.json()) as unknown;
      if (json && typeof json === 'object') {
        parsed = PreviewSchema.parse(json);
      }
    } catch {
      // Allow empty body
    }
    const preview = await getCommerceService().previewOrder(userId, {
      budgetRupees: parsed.budget_rupees,
      extraExcludeAllergens: parsed.extra_exclude_allergens,
    });
    return NextResponse.json(preview);
  } catch (err) {
    return NextResponse.json(toErrorPayload(err), {
      status: isCommerceError(err) ? err.httpStatus : 400,
    });
  }
}
