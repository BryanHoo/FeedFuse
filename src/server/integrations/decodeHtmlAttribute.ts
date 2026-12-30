const HTML_ENTITY_MAP: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00A0',
};

export function decodeHtmlAttribute(value: string): string {
  return value.replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/gi, (match, decimal, hex, named) => {
    if (named) {
      const key = named.toLowerCase();
      return Object.hasOwn(HTML_ENTITY_MAP, key) ? HTML_ENTITY_MAP[key] : match;
    }
    // 上游可能提供非法数字引用。保留原文，避免一个越界码点中断整页快照或图标发现。
    const point = Number.parseInt(decimal ?? hex, decimal ? 10 : 16);
    return point <= 0x10ffff && (point < 0xd800 || point > 0xdfff) ? String.fromCodePoint(point) : match;
  });
}
