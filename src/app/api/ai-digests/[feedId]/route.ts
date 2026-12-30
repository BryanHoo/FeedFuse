import { requireApiSession } from '@/server/domains/auth/services/session';
import { z } from 'zod';
import { violatesConstraint } from '@/server/infra/db/constraints';
import { getPool } from '@/server/infra/db/pool';
import { ok, fail } from '@/server/infra/http/apiResponse';
import { NotFoundError, ValidationError, zodIssuesToFields } from '@/server/infra/http/errors';
import { numericIdSchema } from '@/server/infra/http/idSchemas';
import { getAiDigestConfigByFeedId } from '@/server/domains/ai-digests/repositories/aiDigestRepo';
import { updateAiDigestWithCategoryResolution } from '@/server/domains/ai-digests/services/aiDigestLifecycleService';
import {
  writeUserOperationFailedLog,
  writeUserOperationSucceededLog,
} from '@/server/infra/logging/userOperationLogger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  feedId: numericIdSchema,
});

const categoryInputShape = {
  categoryId: numericIdSchema.nullable().optional(),
  categoryName: z.string().trim().min(1).nullable().optional(),
};

const INTERVAL_OPTIONS_MINUTES = [60, 120, 240, 480, 1440] as const;

const patchBodySchema = z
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

const patchOperationSource = 'app/api/ai-digests/[feedId]';

async function writeAiDigestUpdateFailure(
  err: unknown,
  userId: string,
  context?: Record<string, unknown>,
) {
  await writeUserOperationFailedLog(getPool(), {
    userId,
    actionKey: 'aiDigest.update',
    source: patchOperationSource,
    err,
    context,
  });
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ feedId: string }> },
) {
  const session = await requireApiSession();
  if (session && 'response' in session) {
    return session.response;
  }

  try {
    const params = await context.params;
    const paramsParsed = paramsSchema.safeParse(params);
    if (!paramsParsed.success) {
      return fail(
        new ValidationError('Invalid route params', zodIssuesToFields(paramsParsed.error)),
      );
    }

    const pool = getPool();
    const config = await getAiDigestConfigByFeedId(pool, paramsParsed.data.feedId, session.userId);
    if (!config) {
      return fail(new NotFoundError('AI digest config not found'));
    }

    return ok({
      feedId: config.feedId,
      prompt: config.prompt,
      intervalMinutes: config.intervalMinutes,
      selectedFeedIds: config.selectedFeedIds,
    });
  } catch (err) {
    return fail(err);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ feedId: string }> },
) {
  const session = await requireApiSession();
  if (session && 'response' in session) {
    return session.response;
  }

  try {
    const params = await context.params;
    const paramsParsed = paramsSchema.safeParse(params);
    if (!paramsParsed.success) {
      const error = new ValidationError('Invalid route params', zodIssuesToFields(paramsParsed.error));
      await writeAiDigestUpdateFailure(error, session.userId);
      return fail(error);
    }

    const json = await request.json().catch(() => null);
    if (json && typeof json === 'object' && 'selectedCategoryIds' in (json as Record<string, unknown>)) {
      const error = new ValidationError('Invalid request body', {
        selectedCategoryIds: 'selectedCategoryIds is not allowed',
      });
      await writeAiDigestUpdateFailure(error, session.userId, { feedId: paramsParsed.data.feedId });
      return fail(error);
    }

    const parsed = patchBodySchema.safeParse(json);
    if (!parsed.success) {
      const error = new ValidationError('Invalid request body', zodIssuesToFields(parsed.error));
      await writeAiDigestUpdateFailure(error, session.userId, { feedId: paramsParsed.data.feedId });
      return fail(error);
    }

    const pool = getPool();
    const updated = await updateAiDigestWithCategoryResolution(pool, {
      feedId: paramsParsed.data.feedId,
      userId: session.userId,
      ...parsed.data,
    });
    if (!updated) {
      const error = new NotFoundError('AI digest feed not found');
      await writeAiDigestUpdateFailure(error, session.userId, { feedId: paramsParsed.data.feedId });
      return fail(error);
    }
    await writeUserOperationSucceededLog(pool, {
      userId: session.userId,
      actionKey: 'aiDigest.update',
      source: patchOperationSource,
      context: { feedId: updated.id },
    });

    return ok(updated);
  } catch (err) {
    if (violatesConstraint(err, 'feedCategory')) {
      const error = new ValidationError('Invalid request body', { categoryId: 'not_found' });
      await writeAiDigestUpdateFailure(error, session.userId);
      return fail(error);
    }
    await writeAiDigestUpdateFailure(err, session.userId);
    return fail(err);
  }
}
