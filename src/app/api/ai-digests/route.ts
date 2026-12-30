import { requireApiSession } from '@/server/domains/auth/services/session';
import { z } from 'zod';
import { violatesConstraint } from '@/server/infra/db/constraints';
import { getPool } from '@/server/infra/db/pool';
import { ok, fail } from '@/server/infra/http/apiResponse';
import { ValidationError, zodIssuesToFields } from '@/server/infra/http/errors';
import { numericIdSchema } from '@/server/infra/http/idSchemas';
import { createAiDigestWithCategoryResolution } from '@/server/domains/ai-digests/services/aiDigestLifecycleService';
import {
  writeUserOperationFailedLog,
  writeUserOperationSucceededLog,
} from '@/server/infra/logging/userOperationLogger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const categoryInputShape = {
  categoryId: numericIdSchema.nullable().optional(),
  categoryName: z.string().trim().min(1).nullable().optional(),
};

const INTERVAL_OPTIONS_MINUTES = [60, 120, 240, 480, 1440] as const;

const bodySchema = z
  .strictObject({
    title: z.string().trim().min(1),
    prompt: z.string().trim().min(1),
    intervalMinutes: z.number().int(),
    selectedFeedIds: z.array(numericIdSchema).min(1),
    ...categoryInputShape,
  })
  .refine((value) => !(value.categoryId && value.categoryName), {
    path: ['categoryName'],
    message: 'categoryId and categoryName are mutually exclusive',
  })
  .refine((value) => INTERVAL_OPTIONS_MINUTES.includes(value.intervalMinutes as never), {
    path: ['intervalMinutes'],
    message: 'intervalMinutes is not in allowed options',
  });

const operationSource = 'app/api/ai-digests';

async function writeAiDigestCreateFailure(err: unknown, userId?: string) {
  await writeUserOperationFailedLog(getPool(), {
    userId,
    actionKey: 'aiDigest.create',
    source: operationSource,
    err,
  });
}

export async function POST(request: Request) {
  const session = await requireApiSession();
  if (session && 'response' in session) {
    return session.response;
  }

  try {
    const json = await request.json().catch(() => null);
    if (json && typeof json === 'object' && 'selectedCategoryIds' in (json as Record<string, unknown>)) {
      const error = new ValidationError('Invalid request body', {
        selectedCategoryIds: 'selectedCategoryIds is not allowed',
      });
      await writeAiDigestCreateFailure(error, session.userId);
      return fail(error);
    }

    const parsed = bodySchema.safeParse(json);
    if (!parsed.success) {
      const error = new ValidationError('Invalid request body', zodIssuesToFields(parsed.error));
      await writeAiDigestCreateFailure(error, session.userId);
      return fail(error);
    }

    const pool = getPool();
    const created = await createAiDigestWithCategoryResolution(pool, {
      ...parsed.data,
      userId: session.userId,
    });
    await writeUserOperationSucceededLog(pool, {
      userId: session.userId,
      actionKey: 'aiDigest.create',
      source: operationSource,
      context: { feedId: created.id },
    });
    return ok({ ...created, unreadCount: 0 });
  } catch (err) {
    if (violatesConstraint(err, 'feedCategory')) {
      const error = new ValidationError('Invalid request body', { categoryId: 'not_found' });
      await writeAiDigestCreateFailure(error, session.userId);
      return fail(error);
    }
    await writeAiDigestCreateFailure(err, session.userId);
    return fail(err);
  }
}
