import { AlertCircle, CheckCircle2, Loader2, type LucideIcon } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { DIALOG_FORM_CONTENT_CLASS_NAME } from '@/lib/ui/designSystem';
import type { UserOperationActionKey } from '@/lib/userOperationCatalog';
import type { Category } from '../../../types';
import FeedDialogForm from './FeedDialogForm';
import type {
  FeedDialogInitialValues,
  FeedDialogMode,
  FeedDialogSubmitPayload,
  ValidationState,
} from '../feedDialog.types';
import { useFeedDialogForm } from '../hooks';

export type { FeedDialogSubmitPayload } from '../feedDialog.types';

interface FeedDialogProps {
  mode: FeedDialogMode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  categories: Category[];
  initialValues?: Partial<FeedDialogInitialValues>;
  readOnlyFields?: { title?: boolean; url?: boolean; category?: boolean };
  onSubmit: (payload: FeedDialogSubmitPayload) => Promise<void>;
}

interface ValidationStateMeta {
  messageTone: string;
  icon?: LucideIcon;
  iconClassName?: string;
}

interface ModeMeta {
  actionKey: UserOperationActionKey;
  closeLabel: string;
  dialogTitle: string;
  dialogDescription: string;
  submitLabel: string;
  submittingLabel: string;
}

const VALIDATION_STATE_META: Record<ValidationState, ValidationStateMeta> = {
  idle: {
    messageTone: 'text-muted-foreground',
  },
  validating: {
    messageTone: 'text-muted-foreground',
    icon: Loader2,
    iconClassName: 'animate-spin',
  },
  verified: {
    messageTone: 'text-success',
    icon: CheckCircle2,
  },
  failed: {
    messageTone: 'text-destructive',
    icon: AlertCircle,
  },
};

const MODE_META: Record<FeedDialogMode, ModeMeta> = {
  add: {
    actionKey: 'feed.create',
    closeLabel: '关闭添加 RSS 源',
    dialogTitle: '添加 RSS 源',
    dialogDescription: '验证地址后会自动填写可识别的名称。',
    submitLabel: '添加订阅源',
    submittingLabel: '正在添加订阅源…',
  },
  edit: {
    actionKey: 'feed.update',
    closeLabel: '关闭编辑 RSS 源',
    dialogTitle: '编辑 RSS 源',
    dialogDescription: '修改订阅源不会影响已有文章。',
    submitLabel: '保存订阅源',
    submittingLabel: '正在保存订阅源…',
  },
};


export default function FeedDialog({
  mode,
  open,
  onOpenChange,
  categories,
  initialValues,
  readOnlyFields,
  onSubmit,
}: FeedDialogProps) {
  const modeMeta = MODE_META[mode];
  const form = useFeedDialogForm({
    actionKey: modeMeta.actionKey,
    categories,
    initialValues,
    skipUrlValidation: Boolean(readOnlyFields?.url),
    onSubmit,
    onOpenChange,
  });
  const validationMeta = VALIDATION_STATE_META[form.validationState];
  const ValidationIcon = validationMeta.icon;
  const fieldIdPrefix = mode === 'add' ? 'add-feed' : 'edit-feed';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        closeLabel={modeMeta.closeLabel}
        className={DIALOG_FORM_CONTENT_CLASS_NAME}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          form.urlInputRef.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{modeMeta.dialogTitle}</DialogTitle>
          <DialogDescription>{modeMeta.dialogDescription}</DialogDescription>
        </DialogHeader>
        <FeedDialogForm
          canSave={form.canSave}
          categoryInput={form.categoryInput}
          categoryOptions={form.categoryOptions}
          categoryDisabled={Boolean(readOnlyFields?.category)}
          fieldIdPrefix={fieldIdPrefix}
          messageTone={validationMeta.messageTone}
          onCancel={() => onOpenChange(false)}
          onCategoryChange={form.setCategoryInput}
          onSubmit={form.handleSubmit}
          onTitleBlur={form.handleTitleBlur}
          onTitleChange={form.handleTitleChange}
          onUrlBlur={form.handleUrlBlur}
          onUrlChange={form.handleUrlChange}
          submitError={form.submitError}
          submitLabel={modeMeta.submitLabel}
          submitting={form.submitting}
          submittingLabel={modeMeta.submittingLabel}
          title={form.title}
          titleDisabled={Boolean(readOnlyFields?.title)}
          titleFieldError={form.titleFieldError}
          titleInputRef={form.titleInputRef}
          url={form.url}
          urlDisabled={Boolean(readOnlyFields?.url)}
          urlFieldError={form.urlFieldError}
          urlInputRef={form.urlInputRef}
          validationIcon={ValidationIcon}
          validationIconClassName={validationMeta.iconClassName}
          validationMessage={form.validationMessage}
        />
      </DialogContent>
    </Dialog>
  );
}
