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

export interface FeedFulltextPolicyPatch {
  fullTextOnOpenEnabled: boolean;
  fullTextOnFetchEnabled: boolean;
}

interface FeedFulltextPolicyDialogProps {
  open: boolean;
  feed: Feed | null;
  onOpenChange: (open: boolean) => void;
  onSubmit: (patch: FeedFulltextPolicyPatch) => Promise<void>;
}

export default function FeedFulltextPolicyDialog({
  open,
  feed,
  onOpenChange,
  onSubmit,
}: FeedFulltextPolicyDialogProps) {
  const [fullTextOnOpenEnabled, setFullTextOnOpenEnabled] = useState(false);
  const [fullTextOnFetchEnabled, setFullTextOnFetchEnabled] = useState(false);
  const [saving, setSaving] = useState(false);

  const syncFulltextFlags = (
    patch: {
      fullTextOnOpenEnabled?: boolean;
      fullTextOnFetchEnabled?: boolean;
    },
    preferredPhase: 'fetch' | 'open',
  ) => {
    const next = normalizeFeedAutoTriggerFlags(
      {
        fullTextOnOpenEnabled,
        fullTextOnFetchEnabled,
        ...patch,
      },
      preferredPhase,
    );
    setFullTextOnOpenEnabled(Boolean(next.fullTextOnOpenEnabled));
    setFullTextOnFetchEnabled(Boolean(next.fullTextOnFetchEnabled));
  };

  useEffect(() => {
    if (!open || !feed) return;
    const next = normalizeFeedAutoTriggerFlags({
      fullTextOnOpenEnabled: feed.fullTextOnOpenEnabled,
      fullTextOnFetchEnabled: feed.fullTextOnFetchEnabled,
    });
    setFullTextOnOpenEnabled(Boolean(next.fullTextOnOpenEnabled));
    setFullTextOnFetchEnabled(Boolean(next.fullTextOnFetchEnabled));
    setSaving(false);
  }, [feed, open]);

  const handleSave = () => {
    if (!feed || saving) return;

    void (async () => {
      setSaving(true);
      try {
        await onSubmit({ fullTextOnOpenEnabled, fullTextOnFetchEnabled });
        onOpenChange(false);
      } finally {
        setSaving(false);
      }
    })();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel="关闭全文抓取配置" className={DIALOG_FORM_CONTENT_CLASS_NAME}>
        <DialogHeader>
          <DialogTitle>全文抓取配置</DialogTitle>
          <DialogDescription>收到新文章时，先抓取全文再过滤。保存设置不会立即抓取。</DialogDescription>
        </DialogHeader>

        <div className="divide-y divide-border">
          <div className="flex items-center justify-between gap-4 py-3">
            <Label htmlFor="fulltext-on-open">打开文章时自动抓取全文</Label>
            <Switch
              id="fulltext-on-open"
              checked={fullTextOnOpenEnabled}
              onCheckedChange={(checked) =>
                syncFulltextFlags({ fullTextOnOpenEnabled: checked }, 'open')
              }
            />
          </div>

          <div className="flex items-center justify-between gap-4 py-3">
            <Label htmlFor="fulltext-on-fetch">收到新文章时自动抓取全文</Label>
            <Switch
              id="fulltext-on-fetch"
              checked={fullTextOnFetchEnabled}
              onCheckedChange={(checked) =>
                syncFulltextFlags({ fullTextOnFetchEnabled: checked }, 'fetch')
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
