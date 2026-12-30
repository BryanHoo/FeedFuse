import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { DIALOG_FORM_CONTENT_CLASS_NAME } from '@/lib/ui/designSystem';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { normalizeFeedAutoTriggerFlags } from '@/lib/feeds/feedAutoTriggerPolicy';
import type { Feed } from '../../../types';

export interface FeedTranslationPolicyPatch {
  titleTranslateEnabled: boolean;
  bodyTranslateOnFetchEnabled: boolean;
  bodyTranslateOnOpenEnabled: boolean;
}

interface FeedTranslationPolicyDialogProps {
  open: boolean;
  feed: Feed | null;
  onOpenChange: (open: boolean) => void;
  onSubmit: (patch: FeedTranslationPolicyPatch) => Promise<void>;
}

function resolveInitialBodyTranslateOnOpenEnabled(feed: Feed): boolean {
  return feed.bodyTranslateOnOpenEnabled || (!feed.bodyTranslateOnOpenEnabled && feed.bodyTranslateEnabled);
}

export default function FeedTranslationPolicyDialog({
  open,
  feed,
  onOpenChange,
  onSubmit,
}: FeedTranslationPolicyDialogProps) {
  const [titleTranslateEnabled, setTitleTranslateEnabled] = useState(false);
  const [bodyTranslateOnFetchEnabled, setBodyTranslateOnFetchEnabled] = useState(false);
  const [bodyTranslateOnOpenEnabled, setBodyTranslateOnOpenEnabled] = useState(false);
  const [saving, setSaving] = useState(false);

  const syncBodyTranslationFlags = (
    patch: {
      bodyTranslateOnFetchEnabled?: boolean;
      bodyTranslateOnOpenEnabled?: boolean;
    },
    preferredPhase: 'fetch' | 'open',
  ) => {
    const next = normalizeFeedAutoTriggerFlags(
      {
        bodyTranslateOnFetchEnabled,
        bodyTranslateOnOpenEnabled,
        ...patch,
      },
      preferredPhase,
    );
    setBodyTranslateOnFetchEnabled(Boolean(next.bodyTranslateOnFetchEnabled));
    setBodyTranslateOnOpenEnabled(Boolean(next.bodyTranslateOnOpenEnabled));
  };

  useEffect(() => {
    if (!open || !feed) return;
    setTitleTranslateEnabled(feed.titleTranslateEnabled);
    const next = normalizeFeedAutoTriggerFlags({
      bodyTranslateOnFetchEnabled: feed.bodyTranslateOnFetchEnabled,
      bodyTranslateOnOpenEnabled: resolveInitialBodyTranslateOnOpenEnabled(feed),
    });
    setBodyTranslateOnFetchEnabled(Boolean(next.bodyTranslateOnFetchEnabled));
    setBodyTranslateOnOpenEnabled(Boolean(next.bodyTranslateOnOpenEnabled));
    setSaving(false);
  }, [feed, open]);

  const handleSave = () => {
    if (!feed || saving) return;

    void (async () => {
      setSaving(true);
      try {
        await onSubmit({
          titleTranslateEnabled,
          bodyTranslateOnFetchEnabled,
          bodyTranslateOnOpenEnabled,
        });
        onOpenChange(false);
      } finally {
        setSaving(false);
      }
    })();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel="关闭翻译配置" className={DIALOG_FORM_CONTENT_CLASS_NAME}>
        <DialogHeader>
          <DialogTitle>翻译配置</DialogTitle>
          <DialogDescription>保存设置不会立即翻译。</DialogDescription>
        </DialogHeader>

        <div className="divide-y divide-border">
          <div className="flex items-center justify-between gap-4 py-3">
            <Label htmlFor="translation-title">收到新文章时自动翻译标题</Label>
            <Switch
              id="translation-title"
              checked={titleTranslateEnabled}
              onCheckedChange={setTitleTranslateEnabled}
            />
          </div>

          <div className="flex items-center justify-between gap-4 py-3">
            <Label htmlFor="translation-body-fetch">收到新文章时自动翻译正文</Label>
            <Switch
              id="translation-body-fetch"
              checked={bodyTranslateOnFetchEnabled}
              onCheckedChange={(checked) =>
                syncBodyTranslationFlags({ bodyTranslateOnFetchEnabled: checked }, 'fetch')
              }
            />
          </div>

          <div className="flex items-center justify-between gap-4 py-3">
            <Label htmlFor="translation-body-open">打开文章时自动翻译正文</Label>
            <Switch
              id="translation-body-open"
              checked={bodyTranslateOnOpenEnabled}
              onCheckedChange={(checked) =>
                syncBodyTranslationFlags({ bodyTranslateOnOpenEnabled: checked }, 'open')
              }
            />
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            取消
          </Button>
          <Button type="button" onClick={handleSave} disabled={saving || !feed}>
            保存配置
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
