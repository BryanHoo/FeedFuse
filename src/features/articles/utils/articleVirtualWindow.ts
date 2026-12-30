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

function findRowIndexAtOffset(rows: ArticleVirtualAnchorRow[], scrollOffset: number) {
  let low = 0;
  let high = rows.length - 1;

  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const rowTop = rows[mid].offset;
    const rowBottom = rowTop + rows[mid].height;

    if (scrollOffset < rowTop) {
      high = mid - 1;
      continue;
    }

    if (scrollOffset >= rowBottom) {
      low = mid + 1;
      continue;
    }

    return mid;
  }

  return Math.min(rows.length - 1, low);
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
  const maxVisibleOffset = Math.max(input.scrollTop, input.scrollTop + input.viewportHeight - 1);
  const visibleStartIndex = findRowIndexAtOffset(rows, Math.max(0, input.scrollTop));
  const visibleEndIndex = findRowIndexAtOffset(
    rows,
    Math.max(0, Math.min(maxVisibleOffset, Math.max(0, totalHeight - 1))),
  );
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
  const nextAnchor = input.nextRows.find((row) => row.key === anchorRow.key);
  if (!nextAnchor) return null;
  const anchorOffset = input.previousScrollTop - anchorRow.offset;
  return nextAnchor.offset + Math.min(anchorOffset, nextAnchor.height);
}
