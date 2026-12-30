import { createHash } from 'node:crypto';
import { parseArticleHtml } from '../parseArticleHtml';
import { extractNormalizedVisibleText } from '@/server/integrations/ai/bilingualHtmlTranslator';

export const immersiveSelectors = [
  'p',
  'li',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'blockquote',
] as const;

export interface ImmersiveSegment {
  segmentIndex: number;
  tagName: string;
  text: string;
  domPath: string;
}

function getTagSiblingIndex(element: Element, indices: Map<Element, number>): number {
  const cached = indices.get(element);
  if (cached !== undefined) return cached;

  // 同一父节点的子元素只遍历一次。空段落虽然不参与翻译，仍占用同标签的路径序号。
  const counts = new Map<string, number>();
  for (let node = element.parentElement?.firstElementChild; node; node = node.nextElementSibling) {
    const index = counts.get(node.tagName) ?? 0;
    indices.set(node, index);
    counts.set(node.tagName, index + 1);
  }
  return indices.get(element) ?? 0;
}

function buildDomPath(element: Element, indices: Map<Element, number>): string {
  const parts: string[] = [];
  let current: Element | null = element;

  while (current && current.tagName.toLowerCase() !== 'html') {
    const tag = current.tagName.toLowerCase();
    parts.push(`${tag}[${getTagSiblingIndex(current, indices)}]`);
    current = current.parentElement;
  }

  return parts.reverse().join('>');
}

export function extractImmersiveSegments(html: string): ImmersiveSegment[] {
  const document = parseArticleHtml(html);
  const siblingIndices = new Map<Element, number>();
  const selector = immersiveSelectors.join(',');
  const elements = Array.from(document.querySelectorAll(selector));
  const segments: ImmersiveSegment[] = [];

  for (const element of elements) {
    const text = extractNormalizedVisibleText(element);
    if (!text) continue;

    segments.push({
      segmentIndex: segments.length,
      tagName: element.tagName.toLowerCase(),
      text,
      domPath: buildDomPath(element, siblingIndices),
    });
  }

  if (segments.length === 0 && document.body.children.length === 0) {
    const fallbackText = extractNormalizedVisibleText(document.body);
    if (fallbackText) {
      segments.push({
        segmentIndex: 0,
        tagName: 'p',
        text: fallbackText,
        domPath: 'body[0]>p[0]',
      });
    }
  }

  return segments;
}

export function hashSourceHtml(html: string): string {
  return createHash('sha256').update(html, 'utf8').digest('hex');
}
