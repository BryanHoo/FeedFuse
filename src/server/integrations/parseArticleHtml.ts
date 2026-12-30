import { JSDOM } from 'jsdom';

let parser: DOMParser | undefined;

export function parseArticleHtml(html: string): Document {
  // 仅复用解析器。每次解析都生成独立文档，避免为每篇文章创建窗口或跨请求共享节点。
  if (!parser) {
    const { DOMParser } = new JSDOM().window;
    parser = new DOMParser();
  }
  return parser.parseFromString(html, 'text/html');
}
