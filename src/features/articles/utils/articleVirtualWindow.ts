export interface ArticleVirtualWindowInput {
  rows: ArticleVirtualAnchorRow[];
  scrollTop: number;
  viewportHeight: number;
  overscan: number;
}

export interface ArticleVirtualWindow {
  startIndex: number;
  endIndex: number;
  topSpacerHeight: number;
  bottomSpacerHeight: number;
}

export interface ArticleVirtualAnchorRow {
  key: string;
  height: number;
  offset: number;
}

// 连续的行和视口都是左闭右开区间。顶部恰好落在行尾时取下一行，底部则保留这一行。
// 直接二分行尾，避免 scrollTop 含小数时减去整像素漏掉部分可见的末行。
function findRowIndexAtOffset(rows: ArticleVirtualAnchorRow[], offset: number, endExclusive = false) {
  let low = 0;
  let high = rows.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    const bottom = rows[mid].offset + rows[mid].height;
    if (endExclusive ? bottom < offset : bottom <= offset) low = mid + 1;
    else high = mid;
  }
  return low;
}

export function getArticleVirtualWindow(input: ArticleVirtualWindowInput): ArticleVirtualWindow {
  const { rows } = input;
  const last = rows.at(-1);
  if (!last) {
    return {
      startIndex: 0,
      endIndex: -1,
      topSpacerHeight: 0,
      bottomSpacerHeight: 0,
    };
  }

  const totalHeight = last.offset + last.height;
  const visibleStartIndex = findRowIndexAtOffset(rows, input.scrollTop);
  const visibleEndIndex = input.viewportHeight > 0
    ? findRowIndexAtOffset(rows, input.scrollTop + input.viewportHeight, true)
    : visibleStartIndex;
  const startIndex = Math.max(0, visibleStartIndex - input.overscan);
  const endIndex = Math.min(rows.length - 1, visibleEndIndex + input.overscan);

  return {
    startIndex,
    endIndex,
    topSpacerHeight: rows[startIndex].offset,
    bottomSpacerHeight: totalHeight - rows[endIndex].offset - rows[endIndex].height,
  };
}

export function getArticleVirtualAnchorCompensation(input: {
  previousRows: ArticleVirtualAnchorRow[];
  nextRows: ArticleVirtualAnchorRow[];
  previousScrollTop: number;
}): number | null {
  if (input.previousRows.length === 0 || input.nextRows.length === 0) {
    return null;
  }

  const previousAnchorIndex = findRowIndexAtOffset(input.previousRows, input.previousScrollTop);
  const anchorRow = input.previousRows[previousAnchorIndex];
  // 普通翻页保留行号，头部插入保留倒数行号。两者都必须核对行键，混合变化再回退到查找。
  let nextAnchor: ArticleVirtualAnchorRow | undefined = input.nextRows[previousAnchorIndex];
  if (nextAnchor?.key !== anchorRow.key) {
    nextAnchor = input.nextRows[previousAnchorIndex + input.nextRows.length - input.previousRows.length];
  }
  if (nextAnchor?.key !== anchorRow.key) {
    nextAnchor = input.nextRows.find(row => row.key === anchorRow.key);
  }
  if (!nextAnchor) return null;
  const anchorOffset = input.previousScrollTop - anchorRow.offset;
  return nextAnchor.offset + Math.min(anchorOffset, nextAnchor.height);
}
