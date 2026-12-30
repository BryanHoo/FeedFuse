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
