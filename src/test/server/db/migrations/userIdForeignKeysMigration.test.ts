import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getPool } from '@/server/infra/db/pool';

describe('user_id foreign keys migration', () => {
  const migrationPath = 'src/server/infra/db/migrations/0037_user_id_foreign_keys.sql';

  it('guards every user-private table with a users foreign key', () => {
    expect(existsSync(migrationPath)).toBe(true);
    const sql = readFileSync(migrationPath, 'utf8');

    for (const table of [
      'categories',
      'feeds',
      'articles',
      'fever_accounts',
      'fever_feed_mappings',
      'fever_item_mappings',
      'fever_sync_states',
      'ai_digest_configs',
      'ai_digest_runs',
      'feed_refresh_runs',
      'feed_refresh_run_items',
      'article_tasks',
      'article_translation_sessions',
      'article_translation_segments',
      'article_translation_events',
      'article_ai_summary_sessions',
      'article_ai_summary_events',
      'article_media_attachments',
      'feed_favicons',
      'ai_digest_run_sources',
    ]) {
      expect(sql).toMatch(
        new RegExp(
          `alter table ${table} add constraint ${table}_user_id_fkey foreign key \\(user_id\\) references users\\(id\\) on delete cascade;`,
        ),
      );
    }
  });

  it('keeps nullable system logs tied to existing users', () => {
    expect(existsSync(migrationPath)).toBe(true);
    const sql = readFileSync(migrationPath, 'utf8');

    expect(sql).toMatch(
      /alter table system_logs add constraint system_logs_user_id_fkey foreign key \(user_id\) references users\(id\) on delete set null;/,
    );
  });
});

it.skipIf(!process.env.DATABASE_URL)('迁移后所有带 user_id 的表都引用有效用户，只有系统日志允许保留空归属', async () => {
  // 从实际列反查已验证外键，也覆盖 0037 之后新增的表。
  const { rows } = await getPool().query(`
    select t.relname, a.attnotnull, fk.confdeltype
    from pg_class t
    join pg_attribute a on a.attrelid = t.oid and a.attname = 'user_id'
    left join pg_constraint fk on fk.conrelid = t.oid and fk.conkey = array[a.attnum]
      and fk.contype = 'f' and fk.convalidated and fk.confrelid = 'users'::regclass
      and fk.confkey = array[(select attnum from pg_attribute where attrelid = 'users'::regclass and attname = 'id')]
    where t.relnamespace = current_schema()::regnamespace and t.relkind in ('r', 'p')
  `);
  expect(rows.map(row => row.relname)).toContain('articles');
  for (const row of rows) {
    const log = row.relname === 'system_logs';
    expect(row, row.relname).toMatchObject({ attnotnull: !log, confdeltype: log ? 'n' : 'c' });
  }
});
