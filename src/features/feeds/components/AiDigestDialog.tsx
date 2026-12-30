import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DIALOG_FORM_CONTENT_CLASS_NAME } from "@/lib/ui/designSystem";
import type { Category, Feed } from "../../../types";
import AiDigestDialogForm from "./AiDigestDialogForm";
import { useAiDigestDialogForm } from "../hooks";

type AiDigestDialogMode = "add" | "edit";

interface AiDigestDialogProps {
  mode: AiDigestDialogMode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  categories: Category[];
  feeds: Feed[];
  feedId?: string;
  initialTitle?: string;
  initialCategoryId?: string | null;
}

export default function AiDigestDialog({
  mode,
  open,
  onOpenChange,
  categories,
  feeds,
  feedId,
  initialTitle,
  initialCategoryId,
}: AiDigestDialogProps) {
  const isEditMode = mode === "edit";
  const fieldIdPrefix = isEditMode ? "edit-ai-digest" : "add-ai-digest";
  const form = useAiDigestDialogForm({
    mode,
    categories,
    feeds,
    onOpenChange,
    feedId,
    initialTitle,
    initialCategoryId,
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        closeLabel={isEditMode ? "关闭编辑智能报告源" : "关闭添加智能报告源"}
        className={DIALOG_FORM_CONTENT_CLASS_NAME}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          form.titleInputRef.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{isEditMode ? "编辑智能报告源" : "添加智能报告源"}</DialogTitle>
          <DialogDescription className="sr-only">
            按设定的间隔，从所选来源生成报告。
          </DialogDescription>
        </DialogHeader>

        <AiDigestDialogForm
          fieldIdPrefix={fieldIdPrefix}
          loadingInitialValues={form.loadingInitialValues}
          submitting={form.submitting}
          submitError={form.submitError}
          submitButtonLabel={isEditMode ? "保存智能报告源" : "创建智能报告源"}
          submittingButtonLabel={isEditMode ? "保存中…" : "创建中…"}
          title={form.title}
          titleInputRef={form.titleInputRef}
          titleFieldError={form.titleFieldError}
          onTitleChange={form.setTitle}
          prompt={form.prompt}
          promptFieldError={form.promptFieldError}
          onPromptChange={form.setPrompt}
          intervalMinutes={form.intervalMinutes}
          onIntervalMinutesChange={form.setIntervalMinutes}
          categoryInput={form.categoryInput}
          categoryOptions={form.categoryOptions}
          onCategoryInputChange={form.setCategoryInput}
          sourceFeedOptions={form.sourceFeedOptions}
          sourceCategoryOptions={form.sourceCategoryOptions}
          selectedFeedIds={form.selectedFeedIds}
          sourcesFieldError={form.sourcesFieldError}
          onSelectedFeedIdsChange={form.setSelectedFeedIds}
          onCancel={() => onOpenChange(false)}
          onSubmit={form.handleSubmit}
        />
      </DialogContent>
    </Dialog>
  );
}
