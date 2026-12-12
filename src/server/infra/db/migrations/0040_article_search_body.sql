-- 沿用原搜索的正文优先级和清洗规则，首次迁移回填历史文章，后续抓取全文时自动更新。
alter table articles add column search_body_text text generated always as (
  regexp_replace(
    regexp_replace(
      regexp_replace(coalesce(content_full_html, content_html, ''), '<script[\s\S]*?<\/script>', ' ', 'gi'),
      '<style[\s\S]*?<\/style>', ' ', 'gi'
    ),
    '<[^>]+>', ' ', 'g'
  )
) stored;
