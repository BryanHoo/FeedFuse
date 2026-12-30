import { requireApiSession } from '@/server/domains/auth/services/session';
import { z } from 'zod';
import { getPool } from '@/server/infra/db/pool';
import { ok, fail } from '@/server/infra/http/apiResponse';
import { ValidationError, zodIssuesToFields } from '@/server/infra/http/errors';
import { searchArticles } from '@/server/domains/articles/repositories/articlesRepo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const querySchema = z.object({
  keyword: z.string().trim().min(1).max(120),
  limit: z.coerce.number().int().min(1).max(50).optional(),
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
    const items = await searchArticles(pool, { ...parsed.data, userId: session.userId });
    return ok({ items });
  } catch (err) {
    return fail(err);
  }
}
