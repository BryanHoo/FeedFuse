import { createHash } from 'node:crypto';
import { ServiceUnavailableError } from '@/server/infra/http/errors';
import { mapFeverError } from '@/server/integrations/fever/feverErrors';
import {
  parseFeverEnvelope,
  type FeverEnvelope,
  type FeverFeed,
  type FeverItem,
} from '@/server/integrations/fever/feverSchemas';

function buildFeverApiKey(username: string, apiKey: string): string {
  return createHash('md5').update(`${username}:${apiKey}`, 'utf8').digest('hex');
}

export interface FeverClient {
  listFeeds(): Promise<FeverFeed[]>;
  listItems(sinceId?: string, maxId?: string): Promise<FeverItem[]>;
  markItem(input: { itemId: string; as: 'read' | 'unread' | 'saved' | 'unsaved' }): Promise<void>;
}

export function createFeverClient(input: {
  baseUrl: string;
  username: string;
  apiKey: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
}): FeverClient {
  const fetchImpl = input.fetchImpl ?? fetch;
  const baseUrl = input.baseUrl.replace(/\/+$/, '');
  const feverApiKey = buildFeverApiKey(input.username, input.apiKey);

  async function request(params: URLSearchParams): Promise<FeverEnvelope> {
    // 超时覆盖建立连接和读取响应体；调用方取消时同样中断远端请求。
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new DOMException('Fever request timed out', 'TimeoutError')), input.timeoutMs ?? 10_000);
    const signal = input.signal ? AbortSignal.any([input.signal, controller.signal]) : controller.signal;
    try {
      // Fever 的读写选择器都放在查询串，避免服务端仅验证身份而忽略写操作。
      const response = await fetchImpl(`${baseUrl}?api&${params}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ api_key: feverApiKey }),
        signal,
      });

      if (!response.ok) throw new ServiceUnavailableError(`Fever 请求失败（HTTP ${response.status}）`);

      const json = await response.json();
      return parseFeverEnvelope(json);
    } catch (error) {
      if (signal.reason?.name === 'TimeoutError') throw new ServiceUnavailableError('Fever 请求超时，请重试');
      throw mapFeverError(error);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async listFeeds() {
      const feedsEnvelope = await request(new URLSearchParams({ feeds: '1' }));
      const groupsEnvelope = await request(new URLSearchParams({ groups: '1' }));

      const groupNameByFeedId = new Map(
        Object.entries(groupsEnvelope.groupNameByFeedId ?? {}),
      );

      return (feedsEnvelope.feeds ?? []).map((feed) => ({
        ...feed,
        groupName: groupNameByFeedId.get(feed.id) ?? feed.groupName,
      }));
    },
    async listItems(sinceId, maxId) {
      const params = new URLSearchParams({ items: '1' });
      if (sinceId) {
        params.set('since_id', sinceId);
      }
      if (maxId) {
        params.set('max_id', maxId);
      }

      const envelope = await request(params);
      return envelope.items ?? [];
    },
    async markItem(markInput) {
      await request(new URLSearchParams({ mark: 'item', id: markInput.itemId, as: markInput.as }));
    },
  };
}
