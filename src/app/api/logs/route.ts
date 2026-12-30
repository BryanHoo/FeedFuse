import { requireApiSession } from '@/server/domains/auth/services/session';
import { z } from 'zod';
import { getPool } from '@/server/infra/db/pool';
import { ok, fail } from '@/server/infra/http/apiResponse';
import { ValidationError, zodIssuesToFields } from '@/server/infra/http/errors';
import { clearSystemLogs, getSystemLogs } from '@/server/domains/settings/services/systemLogsService';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const querySchema = z.object({
  keyword: z.string().optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
}).strict();

export async function GET(request: Request) {
  const session = await requireApiSession();
  if (session && 'response' in session) {
    return session.response;
  }

  try {
    const url = new URL(request.url);
    const parsed = querySchema.safeParse(Object.fromEntries(url.searchParams.entries()));

    if (!parsed.success) {
      return fail(new ValidationError('Invalid query', zodIssuesToFields(parsed.error, 'query')));
    }

    const pool = getPool();
    const data = await getSystemLogs(pool, { ...parsed.data, userId: session.userId });
    return ok(data);
  } catch (err) {
    return fail(err);
  }
}

export async function DELETE() {
  const session = await requireApiSession();
  if (session && 'response' in session) {
    return session.response;
  }

  try {
    const pool = getPool();
    const data = await clearSystemLogs(pool, { userId: session.userId });
    return ok(data);
  } catch (err) {
    return fail(err);
  }
}
