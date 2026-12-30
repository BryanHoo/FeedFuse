// 服务端和高亮必须先按输入顺序截取同一组词，避免第九个长词挤掉实际查询的短词。
export function getSearchTerms(query: string): string[] {
  return [...new Set(query.split(/\s+/).filter(Boolean))].slice(0, 8);
}
