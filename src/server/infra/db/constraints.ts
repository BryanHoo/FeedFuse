// 兼容多用户迁移前后的索引名。用户接口沿用按唯一冲突码判断的契约。
const constraints = {
  feedCategory: { code: '23503', names: ['feeds_category_id_fkey', 'feeds_category_user_scope_fkey'] },
  categoryName: { code: '23505', names: ['categories_user_name_unique', 'categories_name_unique'] },
  feedUrl: { code: '23505', names: ['feeds_user_url_unique', 'feeds_url_unique'] },
  feverAccount: { code: '23505', names: ['fever_accounts_user_base_url_username_unique', 'fever_accounts_base_url_username_unique'] },
  username: { code: '23505', names: null },
};

export function violatesConstraint(error: unknown, key: keyof typeof constraints): boolean {
  const { code, names } = constraints[key];
  if (!error || typeof error !== 'object' || !('code' in error) || error.code !== code) return false;
  // 数据库错误可能只返回 SQLSTATE。有约束名时不能把其他关系写入失败误报为业务冲突。
  return !names || !('constraint' in error) ||
    (typeof error.constraint === 'string' && names.includes(error.constraint));
}
