import { requireApiSession } from '@/server/domains/auth/services/session';
import { z } from 'zod';
import { getPool } from '@/server/infra/db/pool';
import { fail, ok } from '@/server/infra/http/apiResponse';
import { NotFoundError, ValidationError, zodIssuesToFields } from '@/server/infra/http/errors';
import { numericIdSchema } from '@/server/infra/http/idSchemas';
import { getAiDigestRunById } from '@/server/domains/ai-digests/repositories/aiDigestRepo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  runId: numericIdSchema,
});

export async function GET(
  _request: Request,
  context: { params: Promise<{ runId: string }> },
) {
  const session = await requireApiSession();
  if (session && 'response' in session) {
    return session.response;
  }

  try {
    const params = await context.params;
    const parsed = paramsSchema.safeParse(params);
    if (!parsed.success) {
      return fail(new ValidationError('Invalid route params', zodIssuesToFields(parsed.error, 'params')));
    }

    const run = await getAiDigestRunById(getPool(), parsed.data.runId, session.userId);
    if (!run) {
      return fail(new NotFoundError('AI digest run not found'));
    }

    return ok({
      id: run.id,
      status: run.status,
      errorCode: run.errorCode,
      errorMessage: run.errorMessage,
      updatedAt: run.updatedAt,
    });
  } catch (err) {
    return fail(err);
  }
}
