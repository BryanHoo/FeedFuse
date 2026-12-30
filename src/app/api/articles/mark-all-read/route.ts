import { requireApiSession } from '@/server/domains/auth/services/session';
import { z } from 'zod';
import { getPool } from '@/server/infra/db/pool';
import { ok, fail } from '@/server/infra/http/apiResponse';
import { ValidationError, zodIssuesToFields } from '@/server/infra/http/errors';
import { optionalNumericIdSchema } from '@/server/infra/http/idSchemas';
import { startFeverBatchRead } from '@/server/domains/fever/services/feverBatchReadService';
import { listBatchReadTasks } from '@/server/domains/fever/repositories/feverBatchReadRepo';
import {
  writeUserOperationFailedLog,
  writeUserOperationStartedLog,
  writeUserOperationSucceededLog,
} from '@/server/infra/logging/userOperationLogger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bodySchema = z.strictObject({
  feedId: optionalNumericIdSchema,
});

export async function POST(request: Request) {
  const session = await requireApiSession();
  if (session && 'response' in session) {
    return session.response;
  }

  try {
    // 只有显式的空对象表示全局已读，截断的 JSON 和拼错的字段必须在写入前拒绝。
    const json = await request.json().catch(() => null);
    const parsed = bodySchema.safeParse(json);
    if (!parsed.success) {
      const error = new ValidationError('Invalid request body', zodIssuesToFields(parsed.error));
      await writeUserOperationFailedLog(getPool(), {
        userId: session.userId,
        actionKey: 'article.markAllRead',
        source: 'app/api/articles/mark-all-read',
        err: error,
      });
      return fail(error);
    }

    const pool = getPool();
    const result = await startFeverBatchRead(pool, {
      feedId: parsed.data.feedId,
      userId: session.userId,
    });
    await (result.task ? writeUserOperationStartedLog : writeUserOperationSucceededLog)(pool, {
      userId: session.userId,
      actionKey: 'article.markAllRead',
      source: 'app/api/articles/mark-all-read',
      context: { feedId: parsed.data.feedId, updatedCount: result.updatedCount, runId: result.task?.id },
    });
    return ok(result, { status: result.task ? 202 : 200 });
  } catch (err) {
    await writeUserOperationFailedLog(getPool(), {
      userId: session.userId,
      actionKey: 'article.markAllRead',
      source: 'app/api/articles/mark-all-read',
      err,
    });
    return fail(err);
  }
}


export async function GET() {
  const session = await requireApiSession();
  if ('response' in session) return session.response;
  try {
    const tasks = await listBatchReadTasks(getPool(), session.userId);
    return ok({ tasks }, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    return fail(error);
  }
}
