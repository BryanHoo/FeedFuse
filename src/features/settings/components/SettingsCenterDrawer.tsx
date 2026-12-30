import { Bot, Flame, KeyRound, Palette, Rss, ScrollText, type LucideIcon } from 'lucide-react';
import { startTransition, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  FROSTED_HEADER_CLASS_NAME,
  SETTINGS_CENTER_SHEET_CLASS_NAME,
} from '@/lib/ui/designSystem';
import { exportOpml, importOpml } from '@/lib/api/apiClient';
import { cn } from '@/lib/utils';
import { useAppStore } from '../../../store/appStore';
import { useSettingsStore } from '../../../store/settingsStore';
import GeneralSettingsPanel from '../panels/GeneralSettingsPanel';
import AISettingsPanel from '../panels/AISettingsPanel';
import LogsSettingsPanel from '../panels/LogsSettingsPanel';
import RssSettingsPanel from '../panels/RssSettingsPanel';
import SecuritySettingsPanel from '../panels/SecuritySettingsPanel';
import FeverAccountSettingsPanel from '../panels/FeverAccountSettingsPanel';
import type { OpmlTransferResultSummary } from '../panels/OpmlTransferSection';
import { useSettingsAutosave } from '../hooks';
import {
  runImmediateFailure,
  runImmediateOperation,
  runImmediateSuccess,
} from '../../notifications/userOperationNotifier';

interface SettingsCenterDrawerProps {
  onClose: () => void;
}

type SettingsSectionKey = 'general' | 'rss' | 'ai' | 'security' | 'fever' | 'logging';

interface SettingsSectionItem {
  key: SettingsSectionKey;
  label: string;
  icon: LucideIcon;
}

const sectionItems: SettingsSectionItem[] = [
  { key: 'general', label: '通用', icon: Palette },
  { key: 'rss', label: 'RSS', icon: Rss },
  { key: 'ai', label: 'AI', icon: Bot },
  { key: 'security', label: '账号与安全', icon: KeyRound },
  { key: 'fever', label: 'Fever 账号', icon: Flame },
  { key: 'logging', label: '日志', icon: ScrollText },
];

const autosaveStatusMeta = {
  idle: {
    label: '',
    toneClass: 'text-muted-foreground',
  },
  saving: {
    label: '保存中…',
    toneClass: 'text-warning',
  },
  saved: {
    label: '已保存',
    toneClass: 'text-success',
  },
  error: {
    label: '保存失败',
    toneClass: 'text-error',
  },
  invalid: {
    label: '请修正字段错误',
    toneClass: 'text-error',
  },
} as const;

function describeErrorField(field: string): string {
  const labels: Record<string, string> = {
    'ai.model': 'AI 模型',
    'ai.apiBaseUrl': 'API 地址',
    'ai.apiKey': 'API 密钥',
    'ai.translation.model': '翻译模型',
    'ai.translation.apiBaseUrl': '翻译 API 地址',
    'ai.translation.apiKey': '翻译 API 密钥',
  };
  if (labels[field]) return labels[field];
  const rssField = field.match(/^rss\.sources\.(\d+)\.(name|url)$/);
  if (rssField) return `第 ${Number(rssField[1]) + 1} 个订阅源${rssField[2] === 'name' ? '名称' : '地址'}`;
  const section = sectionItems.find((item) => field.startsWith(`${item.key}.`));
  return section ? `${section.label}设置` : '设置';
}

export default function SettingsCenterDrawer({ onClose }: SettingsCenterDrawerProps) {
  const [draftVersion, setDraftVersion] = useState(0);
  const [closeConfirmOpen, setCloseConfirmOpen] = useState(false);
  const [activeSection, setActiveSection] = useState<SettingsSectionKey>(() => {
    const key = new URLSearchParams(window.location.search).get('settings');
    return sectionItems.find((item) => item.key === key)?.key ?? 'general';
  });
  const [opmlImporting, setOpmlImporting] = useState(false);
  const [opmlExporting, setOpmlExporting] = useState(false);
  const [lastOpmlImportResult, setLastOpmlImportResult] =
    useState<OpmlTransferResultSummary | null>(null);
  const lastAutosaveStatusRef = useRef<keyof typeof autosaveStatusMeta>('idle');
  const lastSavedNotifyAtRef = useRef(0);
  const rssSnapshotReloadPendingRef = useRef(false);
  const draft = useSettingsStore((state) => state.draft);
  const hydratePersistedSettings = useSettingsStore((state) => state.hydratePersistedSettings);
  const loadDraft = useSettingsStore((state) => state.loadDraft);
  const updateDraft = useSettingsStore((state) => state.updateDraft);
  const saveDraft = useSettingsStore((state) => state.saveDraft);
  const discardDraft = useSettingsStore((state) => state.discardDraft);
  const validationErrors = useSettingsStore((state) => state.validationErrors);
  const validationErrorKeys = Object.keys(validationErrors);
  const hasErrors = validationErrorKeys.length > 0;
  const autosave = useSettingsAutosave({
    draftVersion,
    saveDraft,
    hasErrors,
  });

  const reloadCurrentSnapshot = () =>
    useAppStore.getState().loadSnapshot({ view: useAppStore.getState().selectedView });

  useEffect(() => {
    const previous = lastAutosaveStatusRef.current;
    const current = autosave.status;

    if (current === 'saved' && previous !== 'saved') {
      const now = Date.now();
      if (now - lastSavedNotifyAtRef.current >= 30000) {
        runImmediateSuccess({ actionKey: 'settings.save' });
        lastSavedNotifyAtRef.current = now;
      }

      if (rssSnapshotReloadPendingRef.current) {
        rssSnapshotReloadPendingRef.current = false;
        void reloadCurrentSnapshot();
      }
    }

    if (current === 'error' && previous !== 'error') {
      const result = autosave.saveResult;
      if (result?.shouldNotify) {
        runImmediateFailure({
          actionKey: 'settings.save',
          err: result.err,
        });
      }
    }

    lastAutosaveStatusRef.current = current;
  }, [autosave.status, autosave.saveResult]);

  useEffect(() => {
    void (async () => {
      await hydratePersistedSettings();
      startTransition(() => {
        loadDraft();
      });
    })();
  }, [hydratePersistedSettings, loadDraft]);

  useEffect(() => {
    // 只替换设置相关参数，保留阅读位置，切换页签不增加浏览历史。
    const url = new URL(window.location.href);
    url.searchParams.set('settings', activeSection);
    if (activeSection !== 'logging') url.searchParams.delete('logPage');
    window.history.replaceState(window.history.state, '', url);
  }, [activeSection]);

  const forceClose = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete('settings');
    url.searchParams.delete('logPage');
    window.history.replaceState(window.history.state, '', url);
    discardDraft();
    onClose();
  };

  const handleDraftChange = (
    section: SettingsSectionKey,
    updater: Parameters<typeof updateDraft>[0],
  ) => {
    updateDraft((nextDraft) => {
      updater(nextDraft);
    });
    if (section === 'rss') {
      // RSS 过滤与文章留存影响当前列表，仅在确认保存成功后重新加载快照。
      rssSnapshotReloadPendingRef.current = true;
    }
    setDraftVersion((value) => value + 1);
  };

  const currentStatusMeta = autosaveStatusMeta[autosave.status];
  const hasBlockingState = autosave.status === 'saving' || autosave.status === 'error' || hasErrors;
  const sectionErrors: Record<SettingsSectionKey, number> = {
    general: validationErrorKeys.filter((field) => field.startsWith('general.')).length,
    rss: validationErrorKeys.filter((field) => field.startsWith('rss.')).length,
    ai: validationErrorKeys.filter((field) => field.startsWith('ai.')).length,
    security: 0,
    fever: 0,
    logging: 0,
  };

  const requestClose = () => {
    if (hasBlockingState) {
      setCloseConfirmOpen(true);
      return;
    }

    forceClose();
  };

  const handleOpmlImport = async (file: File) => {
    setOpmlImporting(true);

    try {
      const content = await file.text();
      const result = await runImmediateOperation({
        actionKey: 'opml.import',
        execute: () =>
          importOpml({ content, fileName: file.name }, { notifyOnError: false }),
      });
      setLastOpmlImportResult(result);
      await reloadCurrentSnapshot().catch((err) => {
        console.error(err);
      });
    } catch (err) {
      console.error(err);
    } finally {
      setOpmlImporting(false);
    }
  };

  const handleOpmlExport = async () => {
    setOpmlExporting(true);

    let objectUrl: string | null = null;
    try {
      await runImmediateOperation({
        actionKey: 'opml.export',
        execute: async () => {
          const result = await exportOpml({ notifyOnError: false });
          const blob = new Blob([result.xml], { type: 'application/xml;charset=utf-8' });
          objectUrl = URL.createObjectURL(blob);

          const anchor = document.createElement('a');
          anchor.href = objectUrl;
          anchor.download = result.fileName;
          anchor.click();

          return result;
        },
      });
    } catch (err) {
      console.error(err);
    } finally {
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
      setOpmlExporting(false);
    }
  };

  return (
    <>
      <Sheet
        open
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            requestClose();
          }
        }}
      >
        <SheetContent
          side="right"
          className={SETTINGS_CENTER_SHEET_CLASS_NAME}
          data-testid="settings-center-modal"
          closeLabel="关闭设置"
          overlayProps={{ 'data-testid': 'settings-center-overlay' }}
        >
          <div className="flex h-full flex-col">
            <div className={cn('flex items-center justify-between px-4 py-4 md:px-6', FROSTED_HEADER_CLASS_NAME)}>
              <div className="flex items-center gap-3">
                <SheetTitle className="text-base font-semibold">
                  设置
                </SheetTitle>
                <span
                  role="status"
                  aria-live="polite"
                  className={cn('text-xs', currentStatusMeta.toneClass)}
                >
                  {currentStatusMeta.label}
                </span>
              </div>
              <SheetDescription className="sr-only">FeedFuse 设置中心</SheetDescription>
            </div>

            {/* 错误文本与恢复操作持续显示，网络故障不要求用户修改正确的字段。 */}
            {autosave.status === 'error' || autosave.status === 'invalid' ? (
              <div className="border-b border-border/70 px-4 py-3 md:px-6">
                <div role="alert" className="space-y-1 text-sm text-error">
                  <p>{hasErrors
                    ? '请修正以下字段，修改后会自动保存。'
                    : autosave.saveResult?.failure?.message ?? '保存失败，请稍后点击“重试保存”。'}</p>
                  <p className="text-xs text-muted-foreground">
                    {autosave.saveResult?.failure?.outcome === 'unchanged' || hasErrors
                      ? '本次修改尚未保存；此前成功保存的内容不受影响。'
                      : '本次设置和密钥的保存结果尚未确认；重试会重新提交完整草稿。'}
                    {' '}草稿已保留，请保持设置窗口打开。
                  </p>
                  {hasErrors ? (
                    <ul className="list-inside list-disc">
                      {Object.entries(validationErrors).map(([field, message]) => (
                        <li key={field}>{describeErrorField(field)}：{message}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
                {!hasErrors ? (
                  <Button type="button" size="sm" variant="outline" className="mt-2" onClick={autosave.retry}>
                    重试保存
                  </Button>
                ) : null}
              </div>
            ) : null}

            {closeConfirmOpen ? (
              <div role="alert" className="flex flex-wrap items-center gap-2 border-b p-4 text-sm">
                <p className="mr-auto">关闭后会丢失未成功保存的修改</p>
                <Button autoFocus variant="outline" onClick={() => setCloseConfirmOpen(false)}>
                  继续编辑
                </Button>
                <Button variant="destructive" onClick={forceClose}>放弃修改并关闭</Button>
              </div>
            ) : null}

            {draft ? (
              <Tabs
                value={activeSection}
                onValueChange={(value) => setActiveSection(value as SettingsSectionKey)}
                className="min-h-0 flex-1"
              >
                <div className="flex h-full min-h-0 flex-col md:flex-row">
                  <aside className="border-b border-border/70 bg-muted/40 backdrop-blur md:w-48 md:shrink-0 md:border-b-0 md:border-r supports-[backdrop-filter]:bg-muted/30">
                    <TabsList
                      aria-label="设置导航"
                      className="grid h-auto w-full grid-cols-3 gap-1 rounded-none bg-transparent p-2 md:grid-cols-1 md:p-3"
                    >
                      {sectionItems.map(({ key, label, icon: Icon }) => {
                        const errorCount = sectionErrors[key];

                        return (
                          <TabsTrigger
                            key={key}
                            value={key}
                            data-testid={`settings-section-tab-${key}`}
                            onClick={() => setActiveSection(key)}
                            className="h-9 gap-2 rounded-md px-1 hover:bg-accent data-[state=active]:bg-accent data-[state=active]:text-primary dark:data-[state=active]:text-foreground md:justify-start md:px-3"
                          >
                            <Icon size={16} aria-hidden="true" className="hidden shrink-0 md:block" />
                            {label}
                            {errorCount > 0 ? (
                              <span className="rounded-full bg-destructive px-1.5 text-xs text-destructive-foreground">
                                {errorCount}
                              </span>
                            ) : null}
                          </TabsTrigger>
                        );
                      })}
                    </TabsList>
                  </aside>

                  <div className="min-h-0 min-w-0 flex-1 p-4 md:p-5">
                    <div className="flex h-full min-h-0 w-full flex-col">
                      <TabsContent value="general" className="mt-0 h-full overflow-y-auto">
                        <GeneralSettingsPanel
                          draft={draft}
                          onChange={(updater) => handleDraftChange('general', updater)}
                        />
                      </TabsContent>
                      <TabsContent value="rss" className="mt-0 h-full overflow-y-auto">
                        <RssSettingsPanel
                          draft={draft}
                          onChange={(updater) => handleDraftChange('rss', updater)}
                          opmlImporting={opmlImporting}
                          opmlExporting={opmlExporting}
                          lastOpmlImportResult={lastOpmlImportResult}
                          onOpmlImport={handleOpmlImport}
                          onOpmlExport={handleOpmlExport}
                        />
                      </TabsContent>
                      <TabsContent value="ai" className="mt-0 h-full overflow-y-auto">
                        <AISettingsPanel
                          draft={draft}
                          onChange={(updater) => handleDraftChange('ai', updater)}
                          errors={validationErrors}
                        />
                      </TabsContent>
                      <TabsContent value="security" className="mt-0 h-full overflow-y-auto">
                        <SecuritySettingsPanel />
                      </TabsContent>
                      <TabsContent value="fever" className="mt-0 h-full overflow-y-auto">
                        <FeverAccountSettingsPanel />
                      </TabsContent>
                      <TabsContent value="logging" className="mt-0 h-full min-h-0">
                        <LogsSettingsPanel
                          draft={draft}
                          onChange={(updater) => handleDraftChange('logging', updater)}
                        />
                      </TabsContent>
                    </div>
                  </div>
                </div>
              </Tabs>
            ) : null}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
