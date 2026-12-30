import { decodeHtmlAttribute } from '@/server/integrations/decodeHtmlAttribute';
import { getServerEnv } from '@/server/infra/env';
import { buildImageProxyUrl, getOptionalImageProxySecret } from '@/server/integrations/media/imageProxyUrl';

// 列表快照集中处理图片地址与摘要长度，避免展示逻辑混入分页查询。
const SNAPSHOT_SUMMARY_MAX_CODE_POINTS = 280;

function rewriteImageUrl(value: string | null, thumbnail: boolean): string | null {
  if (!value) return null;
  const sourceUrl = decodeHtmlAttribute(value).trim();
  if (!sourceUrl) return null;
  if (sourceUrl.startsWith('/')) return sourceUrl;

  // 图片地址来自订阅源。先排除无效和过期地址，避免代理签名阶段抛错影响其他文章。
  const secret = getOptionalImageProxySecret(getServerEnv().IMAGE_PROXY_SECRET);
  let url: URL;
  try {
    url = new URL(sourceUrl);
  } catch {
    // 未启用代理时，保留原来由浏览器解析的相对地址。
    return secret ? null : sourceUrl;
  }
  const expires = url.searchParams.get('x-expires');
  if (expires && /^\d+$/.test(expires) && Number(expires) * 1000 <= Date.now()) return null;

  if (!secret) return sourceUrl;
  // 卡片按 96×82 CSS 像素展示，只有预览图需要 2 倍缩略图。
  return buildImageProxyUrl({
    sourceUrl,
    secret,
    ...(thumbnail ? { width: 192, height: 164, quality: 72 } : {}),
  });
}

export function rewritePreviewImage(previewImage: string | null): string | null {
  return rewriteImageUrl(previewImage, true);
}

export function rewriteFeedIcon(iconUrl: string | null): string | null {
  return rewriteImageUrl(iconUrl, false);
}

export function normalizeSnapshotSummary(summary: string | null): string | null {
  if (!summary) return null;

  const normalized = summary.replace(/\s+/g, ' ').trim();
  if (!normalized) return null;

  const codePoints = Array.from(normalized);
  if (codePoints.length <= SNAPSHOT_SUMMARY_MAX_CODE_POINTS) return normalized;

  // 快照只服务列表预览，保留完整摘要给文章详情与翻译资格判断使用。
  return `${codePoints.slice(0, SNAPSHOT_SUMMARY_MAX_CODE_POINTS - 1).join('').trimEnd()}…`;
}

