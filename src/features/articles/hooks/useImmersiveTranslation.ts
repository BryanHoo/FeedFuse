import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createArticleAiTranslateEventSource,
  enqueueArticleAiTranslate,
  getArticleAiTranslateSnapshot,
  retryArticleAiTranslateSegment,
  type ArticleAiTranslateSegmentSnapshotDto,
  type ArticleAiTranslateSessionSnapshotDto,
  type TranslationSegmentStatus,
  type TranslationSessionStatus,
} from '@/lib/api/apiClient';
import { pollWithBackoff } from '@/lib/api/polling';
import { parseEventPayload } from '@/lib/utils';
import {
  beginDeferredOperation,
  failDeferredOperation,
  resolveDeferredOperation,
} from '../../notifications/userOperationNotifier';

export interface ImmersiveTranslationApi {
  enqueueArticleAiTranslate: typeof enqueueArticleAiTranslate;
  getArticleAiTranslateSnapshot: typeof getArticleAiTranslateSnapshot;
  retryArticleAiTranslateSegment: typeof retryArticleAiTranslateSegment;
  createArticleAiTranslateEventSource: typeof createArticleAiTranslateEventSource;
}

interface UseImmersiveTranslationInput {
  articleId: string | null;
  api?: ImmersiveTranslationApi;
}

export interface UseImmersiveTranslationResult {
  viewing: boolean;
  loading: boolean;
  missingApiKey: boolean;
  waitingFulltext: boolean;
  timedOut: boolean;
  session: ArticleAiTranslateSessionSnapshotDto | null;
  segments: ArticleAiTranslateSegmentSnapshotDto[];
  requestTranslation: (input?: { force?: boolean; autoView?: boolean }) => Promise<void>;
  retrySegment: (segmentIndex: number) => Promise<void>;
  setViewing: (value: boolean) => void;
}

interface SegmentPatch {
  segmentIndex: number;
  status?: TranslationSegmentStatus;
  sourceText?: string;
  translatedText?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  updatedAt?: string;
}

const defaultApi: ImmersiveTranslationApi = {
  enqueueArticleAiTranslate,
  getArticleAiTranslateSnapshot,
  retryArticleAiTranslateSegment,
  createArticleAiTranslateEventSource,
};
const TRANSLATION_TIMEOUT_MS = 60_000;

function buildTranslationTerminalReason(input: {
  status: TranslationSessionStatus;
  failedSegments?: number;
  errorMessage?: string | null;
}): string {
  if (input.errorMessage?.trim()) {
    return input.errorMessage.trim();
  }

  if (input.status === 'partial_failed') {
    const failedSegments =
      typeof input.failedSegments === 'number' && input.failedSegments > 0
        ? input.failedSegments
        : 1;
    return `${failedSegments} 个片段翻译失败`;
  }

  return '请稍后重试';
}

function toSortedSegments(
  segments: ArticleAiTranslateSegmentSnapshotDto[],
): ArticleAiTranslateSegmentSnapshotDto[] {
  return [...segments].sort((a, b) => a.segmentIndex - b.segmentIndex);
}

function applySegmentPatch(
  prev: ArticleAiTranslateSegmentSnapshotDto[],
  patch: SegmentPatch,
): ArticleAiTranslateSegmentSnapshotDto[] {
  const byIndex = new Map(prev.map((segment) => [segment.segmentIndex, segment]));
  const existing = byIndex.get(patch.segmentIndex);

  const next: ArticleAiTranslateSegmentSnapshotDto = {
    id: existing?.id ?? `segment-${patch.segmentIndex}`,
    segmentIndex: patch.segmentIndex,
    sourceText: patch.sourceText ?? existing?.sourceText ?? '',
    translatedText:
      patch.translatedText !== undefined
        ? patch.translatedText
        : (existing?.translatedText ?? null),
    status: patch.status ?? existing?.status ?? 'pending',
    errorCode: patch.errorCode !== undefined ? patch.errorCode : (existing?.errorCode ?? null),
    errorMessage:
      patch.errorMessage !== undefined ? patch.errorMessage : (existing?.errorMessage ?? null),
    updatedAt: patch.updatedAt ?? existing?.updatedAt ?? new Date().toISOString(),
  };

  byIndex.set(patch.segmentIndex, next);
  return toSortedSegments(Array.from(byIndex.values()));
}

function parseSegmentIndex(payload: Record<string, unknown>): number | null {
  const value = payload.segmentIndex;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) return null;
  return value;
}

function parseSegmentStatus(
  value: unknown,
  fallback: TranslationSegmentStatus,
): TranslationSegmentStatus {
  if (value === 'pending' || value === 'running' || value === 'succeeded' || value === 'failed') {
    return value;
  }
  return fallback;
}

function parseSessionStatus(
  value: unknown,
  fallback: TranslationSessionStatus,
): TranslationSessionStatus {
  if (
    value === 'running' ||
    value === 'succeeded' ||
    value === 'partial_failed' ||
    value === 'failed'
  ) {
    return value;
  }
  return fallback;
}

export function useImmersiveTranslation(
  input: UseImmersiveTranslationInput,
): UseImmersiveTranslationResult {
  const api = useMemo(() => input.api ?? defaultApi, [input.api]);
  const [viewing, setViewingState] = useState(false);
  // 查看译文与请求进度相互独立，缺配置、等待全文和超时不能同时出现。
  const [phase, setPhase] = useState<'idle' | 'loading' | 'missingConfig' | 'waitingFulltext' | 'timedOut'>('idle');
  const [session, setSessionState] = useState<ArticleAiTranslateSessionSnapshotDto | null>(null);
  const [segments, setSegmentsState] = useState<ArticleAiTranslateSegmentSnapshotDto[]>([]);

  const articleIdRef = useRef<string | null>(input.articleId);
  const [stateArticleId, setStateArticleId] = useState<string | null>(input.articleId);
  const requestTokenRef = useRef(0);
  const eventSourceRef = useRef<EventSource | null>(null);
  const streamCleanupRef = useRef<(() => void) | null>(null);
  const streamTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const translationTrackingKeyRef = useRef<string | null>(null);
  const retryControllerRef = useRef<AbortController | null>(null);

  // 切走时立即丢弃当前文章的临时状态，避免切回时恢复已取消的加载提示。
  if (stateArticleId !== input.articleId) {
    setStateArticleId(input.articleId);
    setViewingState(false);
    setPhase('idle');
    setSessionState(null);
    setSegmentsState([]);
  }

  const clearStreamTimeout = useCallback(() => {
    if (!streamTimeoutRef.current) return;
    clearTimeout(streamTimeoutRef.current);
    streamTimeoutRef.current = null;
  }, []);

  const stopTracking = useCallback(() => {
    retryControllerRef.current?.abort();
    retryControllerRef.current = null;
    clearStreamTimeout();
    streamCleanupRef.current?.();
    streamCleanupRef.current = null;
    eventSourceRef.current?.close();
    eventSourceRef.current = null;
  }, [clearStreamTimeout]);

  const isCurrentRequest = useCallback((articleId: string, token: number): boolean => {
    return articleIdRef.current === articleId && requestTokenRef.current === token;
  }, []);

  const beginTranslationOperation = useCallback((trackingKey: string) => {
    translationTrackingKeyRef.current = trackingKey;
    beginDeferredOperation({
      actionKey: 'article.aiTranslate.generate',
      trackingKey,
    });
  }, []);

  const resolveTranslationOperation = useCallback(() => {
    const trackingKey = translationTrackingKeyRef.current;
    if (!trackingKey) return;
    translationTrackingKeyRef.current = null;
    resolveDeferredOperation({
      actionKey: 'article.aiTranslate.generate',
      trackingKey,
    });
  }, []);

  const failTranslationOperation = useCallback((err?: unknown) => {
    const trackingKey = translationTrackingKeyRef.current;
    if (!trackingKey) return;
    translationTrackingKeyRef.current = null;
    failDeferredOperation({
      actionKey: 'article.aiTranslate.generate',
      trackingKey,
      err,
    });
  }, []);

  const armStreamTimeout = useCallback((articleId: string, token: number) => {
    clearStreamTimeout();
    streamTimeoutRef.current = setTimeout(() => {
      if (!isCurrentRequest(articleId, token)) return;
      setPhase('timedOut');
      failTranslationOperation('处理超时，请稍后重试');
      stopTracking();
    }, TRANSLATION_TIMEOUT_MS);
  }, [clearStreamTimeout, stopTracking, failTranslationOperation, isCurrentRequest]);

  const connectStream = useCallback(
    (articleId: string, token: number, active: ArticleAiTranslateSessionSnapshotDto) => {
      if (!isCurrentRequest(articleId, token)) return;

      stopTracking();
      const stream = api.createArticleAiTranslateEventSource(articleId);
      eventSourceRef.current = stream;
      armStreamTimeout(articleId, token);

      const onSegmentRunning: EventListener = (event) => {
        if (!isCurrentRequest(articleId, token)) return;
        armStreamTimeout(articleId, token);
        const payload = parseEventPayload(event);
        const segmentIndex = parseSegmentIndex(payload);
        if (segmentIndex === null) return;
        setSegmentsState((prev) =>
          applySegmentPatch(prev, {
            segmentIndex,
            status: parseSegmentStatus(payload.status, 'running'),
            updatedAt: typeof payload.updatedAt === 'string' ? payload.updatedAt : undefined,
          }),
        );
      };

      const onSegmentSucceeded: EventListener = (event) => {
        if (!isCurrentRequest(articleId, token)) return;
        armStreamTimeout(articleId, token);
        const payload = parseEventPayload(event);
        const segmentIndex = parseSegmentIndex(payload);
        if (segmentIndex === null) return;
        setSegmentsState((prev) =>
          applySegmentPatch(prev, {
            segmentIndex,
            status: parseSegmentStatus(payload.status, 'succeeded'),
            translatedText:
              typeof payload.translatedText === 'string' ? payload.translatedText : null,
            errorCode: null,
            errorMessage: null,
            updatedAt: typeof payload.updatedAt === 'string' ? payload.updatedAt : undefined,
          }),
        );
      };

      const onSegmentFailed: EventListener = (event) => {
        if (!isCurrentRequest(articleId, token)) return;
        armStreamTimeout(articleId, token);
        const payload = parseEventPayload(event);
        const segmentIndex = parseSegmentIndex(payload);
        if (segmentIndex === null) return;
        setSegmentsState((prev) =>
          applySegmentPatch(prev, {
            segmentIndex,
            status: parseSegmentStatus(payload.status, 'failed'),
            translatedText: null,
            errorCode: typeof payload.errorCode === 'string' ? payload.errorCode : null,
            errorMessage: typeof payload.errorMessage === 'string' ? payload.errorMessage : null,
            updatedAt: typeof payload.updatedAt === 'string' ? payload.updatedAt : undefined,
          }),
        );
      };

      const onSessionCompleted: EventListener = (event) => {
        if (!isCurrentRequest(articleId, token)) return;
        const payload = parseEventPayload(event);
        const nextStatus = parseSessionStatus(payload.status, 'succeeded');
        const reason = buildTranslationTerminalReason({
          status: nextStatus,
          failedSegments:
            typeof payload.failedSegments === 'number'
              ? payload.failedSegments
              : active.failedSegments,
          errorMessage:
            typeof payload.errorMessage === 'string' ? payload.errorMessage : active.rawErrorMessage,
        });
        setSessionState((current) => {
          if (!current) return current;
          return {
            ...current,
            status: nextStatus,
            translatedSegments:
              typeof payload.translatedSegments === 'number'
                ? payload.translatedSegments
                : current.translatedSegments,
            failedSegments:
              typeof payload.failedSegments === 'number'
                ? payload.failedSegments
                : current.failedSegments,
            updatedAt: new Date().toISOString(),
          };
        });
        setPhase('idle');
        if (nextStatus === 'succeeded') {
          resolveTranslationOperation();
        } else {
          failTranslationOperation(reason);
        }
        stopTracking();
      };

      const onSessionFailed: EventListener = (event) => {
        if (!isCurrentRequest(articleId, token)) return;
        const payload = parseEventPayload(event);
        const reason = buildTranslationTerminalReason({
          status: 'failed',
          errorMessage:
            typeof payload.errorMessage === 'string' ? payload.errorMessage : active.rawErrorMessage,
        });
        setSessionState((current) => (current ? { ...current, status: 'failed' } : current));
        setPhase('idle');
        failTranslationOperation(reason);
        stopTracking();
      };

      stream.addEventListener('segment.running', onSegmentRunning);
      stream.addEventListener('segment.succeeded', onSegmentSucceeded);
      stream.addEventListener('segment.failed', onSegmentFailed);
      stream.addEventListener('session.completed', onSessionCompleted);
      stream.addEventListener('session.failed', onSessionFailed);

      streamCleanupRef.current = () => {
        stream.removeEventListener('segment.running', onSegmentRunning);
        stream.removeEventListener('segment.succeeded', onSegmentSucceeded);
        stream.removeEventListener('segment.failed', onSegmentFailed);
        stream.removeEventListener('session.completed', onSessionCompleted);
        stream.removeEventListener('session.failed', onSessionFailed);
      };
    },
    [
      api,
      armStreamTimeout,
      stopTracking,
      failTranslationOperation,
      isCurrentRequest,
      resolveTranslationOperation,
    ],
  );

  const loadSnapshot = useCallback(
    async (articleId: string, token: number) => {
      const snapshot = await api.getArticleAiTranslateSnapshot(articleId);
      if (!isCurrentRequest(articleId, token)) return null;

      setSessionState(snapshot.session);
      setSegmentsState(toSortedSegments(snapshot.segments));

      if (snapshot.session?.status === 'running') {
        setPhase('loading');
        connectStream(articleId, token, snapshot.session);
      } else {
        setPhase('idle');
        stopTracking();
      }

      return snapshot;
    },
    [api, stopTracking, connectStream, isCurrentRequest],
  );

  useEffect(() => {
    articleIdRef.current = input.articleId;
    return () => {
      // 切换文章或卸载后，晚到的入队和快照响应都不能重新启动跟踪。
      requestTokenRef.current += 1;
      translationTrackingKeyRef.current = null;
      stopTracking();
    };
  }, [input.articleId, stopTracking]);

  const requestTranslation = useCallback(async (options?: { force?: boolean; autoView?: boolean }) => {
    const articleId = input.articleId;
    if (!articleId) return;

    const token = requestTokenRef.current + 1;
    requestTokenRef.current = token;
    const force = Boolean(options?.force);
    const autoView = options?.autoView ?? true;

    stopTracking();
    translationTrackingKeyRef.current = null;
    setPhase('loading');

    try {
      const enqueueResult = await api.enqueueArticleAiTranslate(articleId, { force });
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

      if (enqueueResult.reason === 'body_translate_disabled' || enqueueResult.reason === 'source_is_simplified_chinese') {
        setPhase('idle');
        return;
      }

      if (enqueueResult.reason === 'already_translated') {
        setPhase('idle');
        if (autoView) {
          setViewingState(true);
        }
        return;
      }

      beginTranslationOperation(enqueueResult.jobId ?? articleId);
      const snapshot = await loadSnapshot(articleId, token);
      if (!isCurrentRequest(articleId, token)) return;
      if (snapshot?.session?.status === 'succeeded') {
        resolveTranslationOperation();
      } else if (
        snapshot?.session?.status === 'partial_failed' ||
        snapshot?.session?.status === 'failed'
      ) {
        failTranslationOperation(
          buildTranslationTerminalReason({
            status: snapshot.session.status,
            failedSegments: snapshot.session.failedSegments,
            errorMessage: snapshot.session.rawErrorMessage,
          }),
        );
      }
      if (autoView) {
        setViewingState(true);
      }
    } catch (err) {
      console.error(err);
      if (!isCurrentRequest(articleId, token)) return;
      setPhase('idle');
      failTranslationOperation(err);
    }
  }, [
    api,
    stopTracking,
    beginTranslationOperation,
    failTranslationOperation,
    input.articleId,
    isCurrentRequest,
    loadSnapshot,
    resolveTranslationOperation,
  ]);

  const retrySegment = useCallback(
    async (segmentIndex: number) => {
      const articleId = input.articleId;
      if (!articleId) return;

      const token = ++requestTokenRef.current;
      stopTracking();
      translationTrackingKeyRef.current = null;
      setPhase('loading');
      let trackingKey: string | undefined;
      const actionKey = 'article.aiTranslate.retrySegment';

      try {
        const result = await api.retryArticleAiTranslateSegment(articleId, segmentIndex);
        if (!isCurrentRequest(articleId, token)) return;
        if (!result.enqueued && result.reason !== 'already_enqueued') {
          setPhase('idle');
          return;
        }

        trackingKey = result.jobId ?? `${articleId}:${segmentIndex}`;
        beginDeferredOperation({ actionKey, trackingKey });
        // 重试复用会话，旧终态可能仍在快照和 SSE 历史中。只按目标片段判断本次结果。
        const controller = new AbortController();
        retryControllerRef.current = controller;
        const { value, timedOut } = await pollWithBackoff({
          signal: controller.signal,
          timeoutMs: TRANSLATION_TIMEOUT_MS,
          fn: () => api.getArticleAiTranslateSnapshot(articleId),
          onValue: (snapshot) => {
            setViewingState(true);
            setSessionState(snapshot.session);
            setSegmentsState(toSortedSegments(snapshot.segments));
          },
          stop: (snapshot) => {
            const segment = snapshot.segments.find(item => item.segmentIndex === segmentIndex);
            return !segment || segment.status === 'succeeded' || segment.status === 'failed';
          },
        });
        if (!value || !isCurrentRequest(articleId, token)) return;
        const segment = value.segments.find(item => item.segmentIndex === segmentIndex);
        setPhase(timedOut ? 'timedOut' : 'idle');
        if (segment?.status === 'succeeded') {
          resolveDeferredOperation({ actionKey, trackingKey });
        } else {
          const err = timedOut ? '处理超时，请稍后重试' : segment?.errorMessage ?? '请稍后重试';
          failDeferredOperation({ actionKey, trackingKey, err });
        }
      } catch (err) {
        if (!isCurrentRequest(articleId, token)) return;
        console.error(err);
        setPhase('idle');
        if (trackingKey) failDeferredOperation({ actionKey, trackingKey, err });
      }
    },
    [api, input.articleId, isCurrentRequest, stopTracking],
  );

  return {
    viewing,
    loading: phase === 'loading',
    missingApiKey: phase === 'missingConfig',
    waitingFulltext: phase === 'waitingFulltext',
    timedOut: phase === 'timedOut',
    session,
    segments,
    requestTranslation,
    retrySegment,
    setViewing: setViewingState,
  };
}
