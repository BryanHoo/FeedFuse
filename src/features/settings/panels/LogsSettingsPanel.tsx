import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { deleteSystemLogs, getSystemLogs } from '@/lib/api/apiClient';
import type { SettingsDraft } from '../../../store/settingsStore';
import type { LoggingRetentionDays, SystemLogLevel, SystemLogsPage } from '../../../types';
import SettingTooltipLabel from '../components/SettingTooltipLabel';
import { LogList } from './logs/LogList';
import { LogSearchBar } from './logs/LogSearchBar';
import { LogsPagination } from './logs/LogsPagination';

interface LogsSettingsPanelProps {
  draft: SettingsDraft;
  onChange: (updater: (draft: SettingsDraft) => void) => void;
  initialLogsPage?: SystemLogsPage;
}

const LOGS_PAGE_SIZE = 20;
const retentionDayOptions: LoggingRetentionDays[] = [1, 3, 7, 14, 30, 90];
const minLevelOptions: Array<{ value: SystemLogLevel; label: string }> = [
  { value: 'info', label: '全部' },
  { value: 'warning', label: '警告和错误' },
  { value: 'error', label: '仅错误' },
];

function createEmptyLogsPage(page = 1, pageSize = LOGS_PAGE_SIZE): SystemLogsPage {
  return {
    items: [],
    page,
    pageSize,
    total: 0,
    hasPreviousPage: page > 1,
    hasNextPage: false,
  };
}

export default function LogsSettingsPanel({
  draft,
  onChange,
  initialLogsPage,
}: LogsSettingsPanelProps) {
  const logging = draft.persisted.logging;
  const [logsPage, setLogsPage] = useState<SystemLogsPage>(() => initialLogsPage ?? createEmptyLogsPage());
  const [keywordInput, setKeywordInput] = useState('');
  const [keyword, setKeyword] = useState('');
  const [page, setPage] = useState(() => {
    const value = Number(new URLSearchParams(window.location.search).get('logPage'));
    return initialLogsPage?.page ?? (Number.isSafeInteger(value) && value > 0 ? value : 1);
  });
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);
  const [loading, setLoading] = useState(initialLogsPage === undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const requestIdRef = useRef(0);
  const skipInitialLoadRef = useRef(initialLogsPage !== undefined);

  async function loadLogs(input: { keyword?: string; page: number }) {
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setLoading(true);
    setLoadError(null);
    setLogsPage(createEmptyLogsPage(input.page));

    try {
      const data = await getSystemLogs({
        keyword: input.keyword,
        page: input.page,
        pageSize: LOGS_PAGE_SIZE,
      });

      if (requestId !== requestIdRef.current) {
        return;
      }

      // 分享的页码可能因日志过期失效，回到首页，避免用户困在没有分页控件的空页。
      if (input.page > 1 && !data.items.length) {
        setPage(1);
        return;
      }
      setLogsPage(data);
    } catch (err) {
      if (requestId !== requestIdRef.current) {
        return;
      }

      setLoadError(err instanceof Error ? err.message : '加载日志失败');
      setLogsPage(createEmptyLogsPage(input.page));
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }

  useEffect(() => {
    const nextKeyword = keywordInput.trim();
    if (nextKeyword === keyword) {
      return;
    }

    const timer = window.setTimeout(() => {
      setKeyword(nextKeyword);
      setPage(1);
      setExpandedLogId(null);
    }, 300);

    return () => window.clearTimeout(timer);
  }, [keywordInput, keyword]);

  useEffect(() => {
    // 搜索词可能包含账号或请求内容，仅将分页写入地址。
    const url = new URL(window.location.href);
    if (page > 1 && !keyword) url.searchParams.set('logPage', String(page));
    else url.searchParams.delete('logPage');
    window.history.replaceState(window.history.state, '', url);

    if (skipInitialLoadRef.current) {
      skipInitialLoadRef.current = false;
      return;
    }

    void loadLogs({ keyword: keyword || undefined, page });
  }, [keyword, page]);

  const totalPages = logsPage.total > 0 ? Math.ceil(logsPage.total / logsPage.pageSize) : 0;

  async function handleClearLogs() {
    if (clearing) {
      return;
    }

    setClearing(true);

    try {
      await deleteSystemLogs();
      setClearConfirmOpen(false);
      setExpandedLogId(null);

      // Page 1 needs a manual reload because the effect only reacts to changes.
      if (page === 1) {
        await loadLogs({ keyword: keyword || undefined, page: 1 });
        return;
      }

      setPage(1);
    } catch {
      // 请求层已提示失败，保留日志和确认操作供重试。
    } finally {
      setClearing(false);
    }
  }

  return (
    <section className="flex h-full min-h-0 flex-col gap-4">
      <div className="overflow-hidden rounded-lg border border-border bg-background">
        <div className="flex flex-col divide-y divide-border">
          <div className="flex items-center justify-between gap-4 px-4 py-3.5">
            <div>
              <SettingTooltipLabel
                label="记录系统日志"
                description="记录第三方请求和关键任务的运行情况。"
                className="text-sm font-medium text-foreground"
              />
            </div>
            <Switch
              aria-label="启用日志记录"
              checked={logging.enabled}
              onCheckedChange={(checked) =>
                onChange((nextDraft) => {
                  nextDraft.persisted.logging.enabled = checked;
                })
              }
            />
          </div>

          <div className="flex items-center justify-between gap-4 px-4 py-3.5">
            <div>
              <SettingTooltipLabel
                label="日志保留天数"
                description="过期日志会自动删除。"
                className="text-sm font-medium text-foreground"
              />
            </div>
            <div className="w-[132px]">
              <Select
                value={String(logging.retentionDays)}
                onValueChange={(value) => {
                  const next = Number(value) as LoggingRetentionDays;
                  if (!retentionDayOptions.includes(next)) {
                    return;
                  }

                  onChange((nextDraft) => {
                    nextDraft.persisted.logging.retentionDays = next;
                  });
                }}
              >
                <SelectTrigger className="h-8" aria-label="日志保留天数">
                  <SelectValue placeholder="选择天数" />
                </SelectTrigger>
                <SelectContent>
                  {retentionDayOptions.map((days) => (
                    <SelectItem key={days} value={String(days)}>
                      {days} 天
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 px-4 py-3.5">
            <div>
              <SettingTooltipLabel
                label="记录类型"
                description="只保留所选等级及以上的日志。"
                className="text-sm font-medium text-foreground"
              />
            </div>
            <div className="w-[132px]">
              <Select
                value={logging.minLevel}
                onValueChange={(value) => {
                  const next = value as SystemLogLevel;
                  if (!minLevelOptions.some((option) => option.value === next)) {
                    return;
                  }

                  onChange((nextDraft) => {
                    nextDraft.persisted.logging.minLevel = next;
                  });
                }}
              >
                <SelectTrigger className="h-8" aria-label="日志记录类型">
                  <SelectValue placeholder="选择记录类型" />
                </SelectTrigger>
                <SelectContent>
                  {minLevelOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-background">
        <div className="flex items-center gap-3 border-b p-3">
          <div className="min-w-0 flex-1">
            <LogSearchBar keyword={keywordInput} onKeywordChange={setKeywordInput} />
          </div>
          {!clearConfirmOpen && logsPage.total > 0 && (
            <Button variant="outline" className="text-destructive" onClick={() => setClearConfirmOpen(true)}>
              清理全部日志
            </Button>
          )}
        </div>
        {clearConfirmOpen && (
          <div role="alert" className="flex flex-wrap items-center gap-2 border-b p-3 text-sm">
            <p className="mr-auto">全部日志将被删除，且无法恢复。</p>
            <Button autoFocus variant="outline" disabled={clearing} onClick={() => setClearConfirmOpen(false)}>
              取消
            </Button>
            <Button variant="destructive" disabled={clearing} onClick={handleClearLogs}>
              {clearing ? '清理中…' : '确认清理'}
            </Button>
          </div>
        )}

        <LogList
          items={logsPage.items}
          keyword={keyword}
          loading={loading}
          loadError={loadError}
          expandedLogId={expandedLogId}
          onToggleExpand={(id) => {
            setExpandedLogId((current) => (current === id ? null : id));
          }}
        />

        {!loading && !loadError && totalPages > 1 ? (
          <div className="border-t border-border px-4 py-3.5">
            <LogsPagination
              page={logsPage.page}
              totalPages={totalPages}
              onPrevious={() => {
                if (!logsPage.hasPreviousPage) {
                  return;
                }

                setExpandedLogId(null);
                setPage((current) => Math.max(1, current - 1));
              }}
              onNext={() => {
                if (!logsPage.hasNextPage) {
                  return;
                }

                setExpandedLogId(null);
                setPage((current) => current + 1);
              }}
            />
          </div>
        ) : null}
      </div>
    </section>
  );
}
