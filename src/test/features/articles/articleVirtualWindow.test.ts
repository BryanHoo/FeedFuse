import { describe, expect, it } from 'vitest';
import {
  getArticleVirtualAnchorCompensation,
  getArticleVirtualWindow,
} from '../../../features/articles/utils/articleVirtualWindow';

describe('getArticleVirtualWindow', () => {
  const rows = [
    { key: 'section', height: 32, offset: 0 },
    { key: 'a', height: 88, offset: 32 },
    { key: 'b', height: 88, offset: 120 },
    { key: 'c', height: 88, offset: 208 },
  ];

  it('任意半像素滚动位置都覆盖相交行，且留白和渲染行的高度之和不变', () => {
    for (let scrollTop = 0; scrollTop < 296; scrollTop += 0.5) {
      for (const viewportHeight of [1, 32, 88, 296]) {
        const window = getArticleVirtualWindow({ rows, scrollTop, viewportHeight, overscan: 0 });
        const visible = rows.filter(row =>
          row.offset < scrollTop + viewportHeight && row.offset + row.height > scrollTop,
        );
        expect(rows.slice(window.startIndex, window.endIndex + 1)).toEqual(visible);
        const height = visible.reduce((sum, row) => sum + row.height, 0);
        expect(window.topSpacerHeight + height + window.bottomSpacerHeight).toBe(296);
      }
    }
  });

  it('computes visible range with overscan and spacer heights', () => {
    expect(
      getArticleVirtualWindow({
        rows,
        scrollTop: 80,
        viewportHeight: 120,
        overscan: 1,
      }),
    ).toEqual({
      startIndex: 0,
      endIndex: 3,
      topSpacerHeight: 0,
      bottomSpacerHeight: 0,
    });
  });

  it('handles exact boundaries, empty lists and a scroll position past the last row', () => {
    const input = { rows, scrollTop: 120, viewportHeight: 88, overscan: 0 };
    expect(getArticleVirtualWindow(input)).toEqual({
      startIndex: 2, endIndex: 2, topSpacerHeight: 120, bottomSpacerHeight: 88,
    });
    expect(getArticleVirtualWindow({ ...input, rows: [] })).toEqual({
      startIndex: 0, endIndex: -1, topSpacerHeight: 0, bottomSpacerHeight: 0,
    });
    expect(getArticleVirtualWindow({ ...input, scrollTop: 500 })).toEqual({
      startIndex: 3, endIndex: 3, topSpacerHeight: 208, bottomSpacerHeight: 0,
    });
  });
});

describe('getArticleVirtualAnchorCompensation', () => {
  it('任意删除与前后插入后按行键保留锚点，锚点消失则放弃补偿', () => {
    const layout = (keys: string[]) => keys.map((key, i) => ({ key, height: 32, offset: i * 32 }));
    const previousRows = layout(['a', 'b', 'c', 'd']);
    for (let mask = 0; mask < 16; mask++) {
      const kept = previousRows.filter((_, i) => mask & (1 << i)).map(row => row.key);
      for (const nextRows of [layout(kept), layout(['x', ...kept]), layout([...kept, 'y']), layout(['x', ...kept, 'y'])]) {
        for (const anchor of previousRows) {
          const target = nextRows.find(row => row.key === anchor.key);
          const previousScrollTop = anchor.offset + 0.5;
          expect(getArticleVirtualAnchorCompensation({ previousRows, nextRows, previousScrollTop }))
            .toBe(target ? target.offset + 0.5 : null);
        }
      }
    }
  });

  it('keeps the same anchor row offset after prepending rows', () => {
    expect(
      getArticleVirtualAnchorCompensation({
        previousRows: [
          { key: 'section-1', height: 32, offset: 0 },
          { key: 'article-1', height: 88, offset: 32 },
          { key: 'article-2', height: 88, offset: 120 },
        ],
        nextRows: [
          { key: 'section-0', height: 32, offset: 0 },
          { key: 'article-0', height: 88, offset: 32 },
          { key: 'section-1', height: 32, offset: 120 },
          { key: 'article-1', height: 88, offset: 152 },
          { key: 'article-2', height: 88, offset: 240 },
        ],
        previousScrollTop: 70,
      }),
    ).toBe(190);
  });
});
