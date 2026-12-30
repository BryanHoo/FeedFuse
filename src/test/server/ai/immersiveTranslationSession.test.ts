import { describe, expect, it } from 'vitest';
import { extractImmersiveSegments, hashSourceHtml } from '@/server/integrations/ai/immersiveTranslationSession';

describe('immersiveTranslationSession', () => {
  it('extracts only p/h1-h6/li/blockquote segments in source order', () => {
    const segments = extractImmersiveSegments(
      '<article><h1>T</h1><p>A</p><td>X</td><li>B</li></article>',
    );
    expect(segments.map((s) => s.tagName)).toEqual(['h1', 'p', 'li']);
  });

  it('extracts a fallback paragraph when source html is plain text only', () => {
    const segments = extractImmersiveSegments('Hello world');

    expect(segments).toHaveLength(1);
    expect(segments[0]).toMatchObject({
      segmentIndex: 0,
      tagName: 'p',
      text: 'Hello world',
    });
  });

  it('counts skipped siblings by tag and restarts paths inside each parent', () => {
    const segments = extractImmersiveSegments(
      '<section><p></p><h2>A</h2><p><code>x</code></p><p>B</p></section>' +
      '<section><p>C <code>y</code> D</p></section>',
    );
    expect(segments.map(({ segmentIndex, text, domPath }) => [segmentIndex, text, domPath])).toEqual([
      [0, 'A', 'body[0]>section[0]>h2[0]'],
      [1, 'B', 'body[0]>section[0]>p[2]'],
      [2, 'C D', 'body[0]>section[1]>p[0]'],
    ]);
  });

  it('hashSourceHtml returns stable sha256 hash', () => {
    const hash = hashSourceHtml('<article><p>A</p></article>');
    expect(hash).toHaveLength(64);
    expect(hash).toBe(hashSourceHtml('<article><p>A</p></article>'));
  });
});
