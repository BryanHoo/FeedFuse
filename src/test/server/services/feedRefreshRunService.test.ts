import { describe, expect, it } from 'vitest';
import { buildFeedRefreshRunAggregate } from '@/server/domains/feeds/services/feedRefreshRunService';

describe('刷新汇总', () => {
  it.each(['all', 'single'] as const)('%s 的状态、计数和首条失败原因与明细一致', scope => {
    const states = ['queued', 'running', 'succeeded', 'failed'] as const;
    // 穷举长度 0 到 4 的所有状态序列，包含空批次、尚无终态和混合失败。
    for (let size = 0; size <= 4; size++) {
      for (let code = 0; code < states.length ** size; code++) {
        const items = Array.from({ length: size }, (_, i) => ({
          feedId: String(i),
          status: states[Math.floor(code / states.length ** i) % states.length],
          errorMessage: i === 0 ? ' ' : ' 请求超时 ' + i,
        }));
        const result = buildFeedRefreshRunAggregate({ items, scope });
        const failed = items.filter(item => item.status === 'failed');
        const queued = items.filter(item => item.status === 'queued').length;
        const active = items.filter(item => item.status === 'running').length;
        const terminal = !queued && !active;
        expect(result, JSON.stringify(items)).toEqual({
          totalCount: size,
          succeededCount: size - queued - active - failed.length,
          failedCount: failed.length,
          status: terminal ? (failed.length ? 'failed' : 'succeeded') : queued === size ? 'queued' : 'running',
          errorMessage: !terminal || !failed.length ? null : scope === 'all'
            ? `${failed.length} 个订阅源刷新失败` : failed[0].errorMessage.trim() || '请稍后重试',
        });
      }
    }
  });
});
