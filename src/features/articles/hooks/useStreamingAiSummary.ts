import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createArticleAiSummaryEventSource,
  enqueueArticleAiSummary,
  getArticleAiSummarySnapshot,
  type ArticleAiSummarySessionSnapshotDto,
} from '@/lib/api/apiClient';
import { parseEventPayload } from '@/lib/utils';
import {
  beginDeferredOperation,
  failDeferredOperation,
  resolveDeferredOperation,
} from '../../notifications/userOperationNotifier';

export interface StreamingAiSummaryApi {
  enqueueArticleAiSummary: typeof enqueueArticleAiSummary;
  getArticleAiSummarySnapshot: typeof getArticleAiSummarySnapshot;
  createArticleAiSummaryEventSource: typeof createArticleAiSummaryEventSource;
}

interface UseStreamingAiSummaryInput {
  articleId: string | null;
  initialSession?: ArticleAiSummarySessionSnapshotDto | null;
  onCompleted?: (articleId: string) => Promise<void> | void;
  api?: StreamingAiSummaryApi;
}

export interface UseStreamingAiSummaryResult {
  loading: boolean;
  missingApiKey: boolean;
  waitingFulltext: boolean;
  session: ArticleAiSummarySessionSnapshotDto | null;
  requestSummary: (input?: { force?: boolean }) => Promise<void>;
  clearTransientState: () => void;
}

const defaultApi: StreamingAiSummaryApi = {
  enqueueArticleAiSummary,
  getArticleAiSummarySnapshot,
  createArticleAiSummaryEventSource,
};
const SUMMARY_STREAM_TIMEOUT_MS = 60_000;

function getUpdatedAtMs(session: { updatedAt?: string | null } | null): number {
  const updatedAt = session?.updatedAt;
  if (!updatedAt) return 0;
  const parsed = Date.parse(updatedAt);
  return Number.isFinite(parsed) ? parsed : 0;
}

function isPendingSession(session: ArticleAiSummarySessionSnapshotDto | null): boolean {
  return session?.status === 'queued' || session?.status === 'running';
}

type SummaryPhase = 'idle' | 'requesting' | 'missingConfig' | 'waitingFulltext';
type SummarySessions = Record<string, ArticleAiSummarySessionSnapshotDto | null>;

// 渲染和事件归并必须选择同一份快照，避免新会话的增量拼到旧草稿上。
function latestSession(
  local: ArticleAiSummarySessionSnapshotDto | null,
  initial: ArticleAiSummarySessionSnapshotDto | null,
) {
  return !local || getUpdatedAtMs(initial) > getUpdatedAtMs(local) ? initial : local;
}

export function useStreamingAiSummary(
  input: UseStreamingAiSummaryInput,
): UseStreamingAiSummaryResult {
  const api = useMemo(() => input.api ?? defaultApi, [input.api]);
  // 只缓存可恢复的服务端会话。入队中的请求和提示属于当前阅读，切回时不能恢复。
  const [sessions, setSessions] = useState<SummarySessions>(() =>
    input.articleId ? { [input.articleId]: input.initialSession ?? null } : {},
  );
  const [phase, setPhase] = useState<SummaryPhase>('idle');
  const [stateArticleId, setStateArticleId] = useState(input.articleId);
  if (stateArticleId !== input.articleId) {
    setStateArticleId(input.articleId);
    setPhase('idle');
  }

  const articleIdRef = useRef<string | null>(input.articleId);
  const onCompletedRef = useRef(input.onCompleted);
  const initialSessionRef = useRef<ArticleAiSummarySessionSnapshotDto | null>(input.initialSession ?? null);
  const requestTokenRef = useRef(0);
  const eventSourceRef = useRef<EventSource | null>(null);
  const streamCleanupRef = useRef<(() => void) | null>(null);
  const streamTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const operationTrackingKeyRef = useRef<string | null>(null);

  useEffect(() => {
    onCompletedRef.current = input.onCompleted;
  }, [input.onCompleted]);

  useEffect(() => {
    articleIdRef.current = input.articleId;
    initialSessionRef.current = input.initialSession ?? null;
  }, [input.articleId, input.initialSession]);

  const beginSummaryOperation = useCallback((trackingKey: string) => {
    operationTrackingKeyRef.current = trackingKey;
    beginDeferredOperation({
      actionKey: 'article.aiSummary.generate',
      trackingKey,
    });
  }, []);

  const resolveSummaryOperation = useCallback(() => {
    const trackingKey = operationTrackingKeyRef.current;
    if (!trackingKey) return;
    operationTrackingKeyRef.current = null;
    resolveDeferredOperation({
      actionKey: 'article.aiSummary.generate',
      trackingKey,
    });
  }, []);

  const failSummaryOperation = useCallback((err?: unknown) => {
    const trackingKey = operationTrackingKeyRef.current;
    if (!trackingKey) return;
    operationTrackingKeyRef.current = null;
    failDeferredOperation({
      actionKey: 'article.aiSummary.generate',
      trackingKey,
      err,
    });
  }, []);

  const session = latestSession(input.articleId ? sessions[input.articleId] : null, input.initialSession ?? null);

  const updateSession = useCallback((
    articleId: string,
    update: (session: ArticleAiSummarySessionSnapshotDto) => ArticleAiSummarySessionSnapshotDto,
  ) => {
    const initial = initialSessionRef.current;
    setSessions((current) => {
      const previous = latestSession(current[articleId], initial);
      return previous ? { ...current, [articleId]: update(previous) } : current;
    });
  }, []);

  const clearStreamTimeout = useCallback(() => {
    if (!streamTimeoutRef.current) return;
    clearTimeout(streamTimeoutRef.current);
    streamTimeoutRef.current = null;
  }, []);

  const closeStream = useCallback(() => {
    clearStreamTimeout();
    streamCleanupRef.current?.();
    streamCleanupRef.current = null;
    eventSourceRef.current?.close();
    eventSourceRef.current = null;
  }, [clearStreamTimeout]);

  const isCurrentRequest = useCallback((articleId: string, token: number): boolean => {
    return articleIdRef.current === articleId && requestTokenRef.current === token;
  }, []);

  const armStreamTimeout = useCallback(
    (articleId: string, token: number) => {
      clearStreamTimeout();
      streamTimeoutRef.current = setTimeout(() => {
        if (!isCurrentRequest(articleId, token)) return;

        updateSession(articleId, (baseSession) => {
          const now = new Date().toISOString();
          return {
            ...baseSession,
            status: 'failed',
            errorCode: 'ai_timeout',
            errorMessage: '处理超时，请稍后重试',
            finishedAt: baseSession.finishedAt ?? now,
            updatedAt: now,
          };
        });

        failSummaryOperation('处理超时，请稍后重试');
        closeStream();
      }, SUMMARY_STREAM_TIMEOUT_MS);
    },
    [clearStreamTimeout, closeStream, failSummaryOperation, isCurrentRequest, updateSession],
  );

  const connectStream = useCallback(
    (articleId: string, token: number) => {
      if (!isCurrentRequest(articleId, token)) return;

      closeStream();
      const stream = api.createArticleAiSummaryEventSource(articleId);
      eventSourceRef.current = stream;
      armStreamTimeout(articleId, token);

      // 游标随同一个 EventSource 的自动重连保留；忽略重复或迟到的事件，防止增量重复追加。
      let lastEventId = -1n;
      const acceptEvent = (event: Event): boolean => {
        if (!isCurrentRequest(articleId, token)) return false;
        const id = (event as MessageEvent).lastEventId;
        if (!id) return true;
        if (!/^\d+$/.test(id)) return false;
        const parsed = BigInt(id);
        if (parsed <= lastEventId) return false;
        lastEventId = parsed;
        return true;
      };

      const onSummaryDelta: EventListener = (event) => {
        if (!acceptEvent(event)) return;
        armStreamTimeout(articleId, token);
        const payload = parseEventPayload(event);
        const deltaText = typeof payload.deltaText === 'string' ? payload.deltaText : '';
        if (!deltaText) return;

        updateSession(articleId, (baseSession) => ({
          ...baseSession,
          status: baseSession.status === 'queued' ? 'running' : baseSession.status,
          draftText: `${baseSession.draftText}${deltaText}`,
          updatedAt: new Date().toISOString(),
        }));
      };

      const onSummarySnapshot: EventListener = (event) => {
        if (!acceptEvent(event)) return;
        armStreamTimeout(articleId, token);
        const payload = parseEventPayload(event);
        if (typeof payload.draftText !== 'string') return;
        const draftText = payload.draftText;

        updateSession(articleId, (baseSession) => ({
          ...baseSession,
          draftText,
          updatedAt: new Date().toISOString(),
        }));
      };

      const onSessionCompleted: EventListener = (event) => {
        if (!acceptEvent(event)) return;
        const payload = parseEventPayload(event);

        updateSession(articleId, (baseSession) => {
          const finalText =
            typeof payload.finalText === 'string' && payload.finalText.trim()
              ? payload.finalText
              : baseSession.draftText;
          return {
            ...baseSession,
            status: 'succeeded',
            draftText: finalText,
            finalText,
            errorCode: null,
            errorMessage: null,
            finishedAt: baseSession.finishedAt ?? new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
        });
        resolveSummaryOperation();
        closeStream();
        void Promise.resolve(onCompletedRef.current?.(articleId)).catch((err) => {
          console.error(err);
        });
      };

      const onSessionFailed: EventListener = (event) => {
        if (!acceptEvent(event)) return;
        const payload = parseEventPayload(event);

        updateSession(articleId, (baseSession) => ({
          ...baseSession,
          status: 'failed',
          draftText:
            typeof payload.draftText === 'string' ? payload.draftText : baseSession.draftText,
          errorCode: typeof payload.errorCode === 'string' ? payload.errorCode : null,
          errorMessage: typeof payload.errorMessage === 'string' ? payload.errorMessage : null,
          // Keep the upstream raw error so the UI can surface the original failure.
          rawErrorMessage:
            typeof payload.rawErrorMessage === 'string'
              ? payload.rawErrorMessage
              : baseSession.rawErrorMessage ?? null,
          finishedAt: baseSession.finishedAt ?? new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }));
        failSummaryOperation(
          typeof payload.errorMessage === 'string'
            ? payload.errorMessage
            : '摘要生成失败，请稍后重试',
        );
        closeStream();
      };

      stream.addEventListener('summary.delta', onSummaryDelta);
      stream.addEventListener('summary.snapshot', onSummarySnapshot);
      stream.addEventListener('session.completed', onSessionCompleted);
      stream.addEventListener('session.failed', onSessionFailed);

      streamCleanupRef.current = () => {
        stream.removeEventListener('summary.delta', onSummaryDelta);
        stream.removeEventListener('summary.snapshot', onSummarySnapshot);
        stream.removeEventListener('session.completed', onSessionCompleted);
        stream.removeEventListener('session.failed', onSessionFailed);
      };
    },
    [api, armStreamTimeout, closeStream, failSummaryOperation, isCurrentRequest, resolveSummaryOperation, updateSession],
  );

  const loadSnapshot = useCallback(
    async (articleId: string, token: number) => {
      const snapshot = await api.getArticleAiSummarySnapshot(articleId);
      if (!isCurrentRequest(articleId, token)) return null;

      setSessions((current) => ({ ...current, [articleId]: snapshot.session }));
      setPhase('idle');

      if (isPendingSession(snapshot.session)) {
        connectStream(articleId, token);
      } else {
        closeStream();
      }

      return snapshot;
    },
    [api, closeStream, connectStream, isCurrentRequest],
  );

  useEffect(() => {
    return () => {
      // 切换文章或卸载后，晚到的入队和快照响应都不能重新启动跟踪。
      requestTokenRef.current += 1;
      operationTrackingKeyRef.current = null;
      closeStream();
    };
  }, [closeStream, input.articleId]);

  useEffect(() => {
    if (!input.articleId) return;
    if (!isPendingSession(session)) return;
    if (eventSourceRef.current) return;

    const token = requestTokenRef.current;
    connectStream(input.articleId, token);
  }, [connectStream, input.articleId, session]);

  const requestSummary = useCallback(
    async (options?: { force?: boolean }) => {
      const articleId = input.articleId;
      if (!articleId) return;

      const token = requestTokenRef.current + 1;
      requestTokenRef.current = token;
      const force = Boolean(options?.force);

      closeStream();
      operationTrackingKeyRef.current = null;
      setPhase('requesting');

      try {
        const enqueueResult = force
          ? await api.enqueueArticleAiSummary(articleId, { force: true })
          : await api.enqueueArticleAiSummary(articleId);
        if (!isCurrentRequest(articleId, token)) return;

        if (
          enqueueResult.reason === 'missing_api_key' ||
          enqueueResult.reason === 'missing_ai_config'
        ) {
          setPhase('missingConfig');
          return;
        }

        if (enqueueResult.reason === 'fulltext_pending') {
          setPhase('waitingFulltext');
          return;
        }

        if (enqueueResult.reason === 'already_summarized') {
          setPhase('idle');
          closeStream();
          return;
        }

        if (enqueueResult.enqueued || enqueueResult.reason === 'already_enqueued') {
          beginSummaryOperation(enqueueResult.sessionId ?? articleId);
          const snapshot = await loadSnapshot(articleId, token);
          if (!isCurrentRequest(articleId, token)) return;
          if (snapshot?.session?.status === 'succeeded') {
            resolveSummaryOperation();
          } else if (snapshot?.session?.status === 'failed') {
            failSummaryOperation(
              snapshot.session.errorMessage ?? snapshot.session.rawErrorMessage ?? '请稍后重试',
            );
          }
          return;
        }

        setPhase('idle');
      } catch (err) {
        console.error(err);
        if (!isCurrentRequest(articleId, token)) return;
        setPhase('idle');
        failSummaryOperation(err);
      }
    },
    [
      api,
      beginSummaryOperation,
      closeStream,
      failSummaryOperation,
      input.articleId,
      isCurrentRequest,
      loadSnapshot,
      resolveSummaryOperation,
    ],
  );

  const clearTransientState = useCallback(() => {
    setPhase((current) => current === 'requesting' ? current : 'idle');
  }, []);

  return {
    loading: phase === 'requesting' || isPendingSession(session),
    missingApiKey: phase === 'missingConfig',
    waitingFulltext: phase === 'waitingFulltext',
    session,
    requestSummary,
    clearTransientState,
  };
}
