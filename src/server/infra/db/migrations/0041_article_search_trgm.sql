-- 自托管数据库可能没有安装扩展包或不允许创建扩展，此时保留原有的逐行搜索能力。
do $$
begin
  begin
    create extension if not exists pg_trgm;
  exception when insufficient_privilege or feature_not_supported then
    raise warning 'Skipping article search index: %', sqlerrm;
    return;
  end;

  -- 与 searchArticles 的表达式和可见状态保持一致，全文更新时由 PostgreSQL 自动维护。
  create index if not exists articles_search_trgm_idx on articles using gin (
    (coalesce(title_zh, '') || ' ' || title || ' ' || title_original || ' ' ||
     coalesce(summary, '') || ' ' || search_body_text) gin_trgm_ops
  ) where filter_status in ('passed', 'error');

  -- 新导入的库可能把数百个订阅源估成一个，导致每个源都重复扫描全文索引。
  analyze feeds;
  analyze articles;
end
$$;
