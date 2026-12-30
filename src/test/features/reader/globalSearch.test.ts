import { describe, expect, it } from 'vitest';
import {
  GLOBAL_SEARCH_HIGHLIGHT_CLASS_NAME,
  highlightHtmlByQuery,
  highlightPlainText,
  tokenizeGlobalSearchQuery,
} from '../../../features/reader/utils/globalSearch';

describe('globalSearch utilities', () => {
  it('按输入顺序选取前八个不同搜索词，高亮优先级不能改变服务端选词', () => {
    for (let n = 1; n <= 12; n++) {
      const words = Array.from({ length: n }, (_, i) => '字'.repeat(i + 1));
      const query = words.flatMap(word => [word, word]).join('  ');
      expect(tokenizeGlobalSearchQuery(query)).toEqual(words.slice(0, 8).reverse());
    }
  });

  it('tokenizes query by whitespace and removes duplicates', () => {
    expect(tokenizeGlobalSearchQuery('  FeedFuse  search FeedFuse  ')).toEqual([
      'FeedFuse',
      'search',
    ]);
  });

  it('highlights plain text by query tokens', () => {
    expect(highlightPlainText('FeedFuse search result', 'FeedFuse result')).toEqual([
      { text: 'FeedFuse', matched: true },
      { text: ' search ', matched: false },
      { text: 'result', matched: true },
    ]);
  });

  it('uses the same case and accent rules for result excerpts and article text', () => {
    const text = 'CAFÉ café cafe';
    const matches = highlightPlainText(text, 'café').filter((part) => part.matched);
    expect(matches.map((part) => part.text)).toEqual(['CAFÉ', 'café']);
    const doc = new DOMParser().parseFromString(highlightHtmlByQuery(text, 'café'), 'text/html');
    expect(Array.from(doc.querySelectorAll('mark'), (mark) => mark.textContent)).toEqual(['CAFÉ', 'café']);
  });

  it('highlights text nodes inside html without breaking element structure', () => {
    const html = '<p>Hello <strong>FeedFuse</strong> world</p>';
    const highlighted = highlightHtmlByQuery(html, 'FeedFuse world');

    expect(highlighted).toContain('<strong><mark');
    expect(highlighted).toContain('FeedFuse</mark></strong>');
    expect(highlighted).toContain('<mark');
    expect(highlighted).toContain('world</mark>');
    expect(highlighted).toContain('<p>');
    expect(highlighted).toContain(GLOBAL_SEARCH_HIGHLIGHT_CLASS_NAME);
  });
});
