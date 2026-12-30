import { ChevronDown, ChevronRight } from 'lucide-react';
import type { SystemLogItem, SystemLogLevel } from '../../../../types';

interface LogListItemProps {
  item: SystemLogItem;
  expanded: boolean;
  onToggle: () => void;
}

const levelLabels: Record<SystemLogLevel, string> = {
  info: '信息',
  warning: '警告',
  error: '错误',
};

function formatLogTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return date.toLocaleString('zh-CN', {
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function LogListItem({ item, expanded, onToggle }: LogListItemProps) {
  const Chevron = expanded ? ChevronDown : ChevronRight;
  const hasDetails = Boolean(item.details) || Object.keys(item.context).length > 0;
  const summary = (
    <span className="min-w-0 flex-1 break-words">
      <span className="block text-sm text-foreground">{item.message}</span>
      <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className={item.level === 'error' ? 'text-destructive' : undefined}>
          {levelLabels[item.level]}
        </span>
        <span>{item.category}</span>
        {item.category !== item.source && <span>{item.source}</span>}
        <time className="tabular-nums sm:ml-auto">{formatLogTime(item.createdAt)}</time>
      </span>
    </span>
  );

  return (
    <article>
      {hasDetails ? (
        <button
          type="button"
          className="flex w-full items-center gap-2 rounded-md p-2 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          onClick={onToggle}
          aria-expanded={expanded}
        >
          {summary}
          <Chevron aria-hidden="true" className="size-4 shrink-0" />
        </button>
      ) : (
        <div className="flex p-2">{summary}</div>
      )}

      {hasDetails && expanded ? (
        <div className="space-y-2 p-2">
          {item.details ? (
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted/50 p-3 text-xs text-foreground/80">
              {item.details}
            </pre>
          ) : null}
          {Object.keys(item.context).length > 0 ? (
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted/50 p-3 text-xs text-foreground/80">
              {JSON.stringify(item.context, null, 2)}
            </pre>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
