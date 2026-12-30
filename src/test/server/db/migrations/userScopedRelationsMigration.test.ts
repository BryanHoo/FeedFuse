import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getPool } from '@/server/infra/db/pool';

describe('user scoped relations migration', () => {
  const migrationPath = 'src/server/infra/db/migrations/0036_user_scoped_relations.sql';

  it('adds user-scoped uniqueness for async task and mapping tables', () => {
    expect(existsSync(migrationPath)).toBe(true);
    const sql = readFileSync(migrationPath, 'utf8');

    expect(sql).toContain('article_tasks_user_article_type_unique');
    expect(sql).toContain('feed_refresh_run_items_user_run_feed_unique');
    expect(sql).toContain('fever_feed_mappings_user_account_feed_unique');
    expect(sql).toContain('fever_item_mappings_user_account_item_unique');
    expect(sql).toContain('fever_sync_states_user_account_unique');
  });

  it('adds database guards for cross-user relation writes', () => {
    expect(existsSync(migrationPath)).toBe(true);
    const sql = readFileSync(migrationPath, 'utf8');

    expect(sql).toContain('ensure_user_scoped_relations()');
    expect(sql).toContain('articles_duplicate_user_scope_fkey');
    expect(sql).toContain('article_ai_summary_sessions_superseded_user_scope_fkey');
    expect(sql).toContain('article task must belong to same user as article');
    expect(sql).toContain('feed refresh run item must belong to same user as run and feed');
    expect(sql).toContain('fever mapping must belong to same user as account and local feed');
    expect(sql).toContain('ai digest source must belong to same user as run and article');
    expect(sql).toContain('ai_digest_configs_selected_feeds_user_scope_fkey');
    expect(sql).toContain('before insert or update of user_id, article_id, superseded_by_session_id');
  });
});

it.skipIf(!process.env.DATABASE_URL)('同一组分类、来源、文章和任务绑定仅在归属相同时成功', async () => {
  const db = await getPool().connect();
  try {
    await db.query('begin');
    const { rows: users } = await db.query(`insert into users(username)
      select gen_random_uuid()::text from generate_series(1, 2) returning id`);
    const fixtures = [];
    for (const { id } of users) {
      const { rows: [row] } = await db.query(`
        with c as (insert into categories(user_id,name) values ($1,'新闻') returning id),
             f as (insert into feeds(user_id,title,url) values ($1,'RSS','https://example.org/rss') returning id),
             d as (insert into feeds(user_id,kind,title,url) values ($1,'ai_digest','AI','https://example.org/digest') returning id)
        select c.id as category, f.id as feed, d.id as digest from c,f,d`, [id]);
      const { rows: [article, copy] } = await db.query(`insert into articles(user_id,feed_id,title,dedupe_key)
        values ($1,$2,'新闻','first'), ($1,$2,'副本','copy') returning id`, [id, row.feed]);
      fixtures.push({ ...row, id, article: article.id, copy: copy.id });
    }
    for (const owner of fixtures) {
      for (const target of fixtures) {
        const cases = [
          ['update feeds set category_id=$2 where id=$1', [owner.feed, target.category], 'feeds_category_user_scope_fkey'],
          [`insert into articles(user_id,feed_id,title,dedupe_key) values ($1,$2,'重复','next')`,
            [owner.id, target.feed], 'articles_feed_user_scope_fkey'],
          ['update articles set duplicate_of_article_id=$2 where id=$1', [owner.copy, target.article], 'articles_duplicate_user_scope_fkey'],
          [`insert into article_tasks(user_id,article_id,type,status) values ($1,$2,'fulltext','queued')`,
            [owner.id, target.article], 'article_tasks_article_user_scope_fkey'],
          [`insert into ai_digest_configs(user_id,feed_id,selected_feed_ids,interval_minutes,prompt,last_window_end_at)
            values ($1,$2,$3,60,'摘要',now())`, [owner.id, owner.digest, owner === target ? [owner.feed] : [owner.feed, target.feed]], 'ai_digest_configs_selected_feeds_user_scope_fkey'],
        ] as const;
        for (const [sql, params, constraint] of cases) {
          // 真实外键错误会使事务中止，每个组合都从同一份未修改的夹具开始。
          await db.query('savepoint binding');
          const result = db.query(sql, [...params]);
          if (owner === target) await expect(result).resolves.toMatchObject({ rowCount: 1 });
          else await expect(result).rejects.toMatchObject({ code: '23503', constraint });
          await db.query('rollback to binding');
        }
      }
    }
  } finally {
    await db.query('rollback');
    db.release();
  }
});
