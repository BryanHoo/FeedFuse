import { requireApiSession } from '@/server/domains/auth/services/session';
import { z } from 'zod';
import { getPool } from '@/server/infra/db/pool';
import { ok, fail } from '@/server/infra/http/apiResponse';
import { ValidationError } from '@/server/infra/http/errors';
import {
  getReaderArticlePage,
  getReaderSnapshot,
  getReaderUpdates,
} from '@/server/domains/reader/services/readerSnapshotService';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const querySchema = z.object({
  mode: z.enum(['full', 'page', 'updates']).default('full'),
  compact: z.enum(['true', 'false']).transform(value => value === 'true').optional(),
  view: z.string().optional().default('all'),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  cursor: z.string().optional(),
  unreadOnly: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  includeFiltered: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});

function zodIssuesToFields(error: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join('.') || 'query';
    if (!fields[key]) fields[key] = issue.message;
  }
  return fields;
}

export async function GET(request: Request) {
  const session = await requireApiSession();
  if (session && 'response' in session) {
    return session.response;
  }

  try {
    const url = new URL(request.url);
    const parsed = querySchema.safeParse({
      mode: url.searchParams.get('mode') ?? undefined,
      compact: url.searchParams.get('compact') ?? undefined,
      view: url.searchParams.get('view') ?? undefined,
      limit: url.searchParams.get('limit') ?? undefined,
      cursor: url.searchParams.get('cursor') ?? undefined,
      unreadOnly: url.searchParams.get('unreadOnly') ?? undefined,
      includeFiltered: url.searchParams.get('includeFiltered') ?? undefined,
    });
    if (!parsed.success) {
      return fail(new ValidationError('Invalid query', zodIssuesToFields(parsed.error)));
    }

    const pool = getPool();
    const { mode, ...query } = parsed.data;
    const input = { ...query, userId: session.userId };
    if (mode === 'updates') return ok(await getReaderUpdates(pool, input));
    if (mode === 'page') return ok(await getReaderArticlePage(pool, input));
    return ok(await getReaderSnapshot(pool, input));
  } catch (err) {
    return fail(err);
  }
}
