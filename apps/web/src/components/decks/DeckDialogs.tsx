"use client";

import { useTranslations } from "next-intl";
import { useRef, useState, type FormEvent } from "react";
import { DECK_TITLE_MAX, deckTitleSchema } from "@moddeck/shared";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { ApiError } from "@/lib/api/client";
import { IMPORT_MAX_MB, resolveImportErrorKey, validatePdfFile } from "@/lib/editor/import-error";

function useErrorText() {
  const t = useTranslations("decks.errors");
  const tImport = useTranslations("editor.import");
  return (error: unknown, hasPdf = false) => {
    if (error instanceof ApiError && (error.code === "DECK_LIVE" || error.code === "NOT_FOUND")) {
      return t(error.code);
    }
    if (hasPdf) {
      return tImport(`errors.${resolveImportErrorKey(error)}`, { size: IMPORT_MAX_MB });
    }
    return t("generic");
  };
}

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${bytes} B`;
}

export interface CreateDeckPdfOption {
  file: File;
  onProgress: (sent: number, total: number) => void;
}

/** New deck and Rename (MD-15 H01): name field (plus optional PDF import on create). */
export function DeckTitleDialog({
  mode,
  initialTitle = "",
  onSubmit,
  onClose,
}: {
  mode: "create" | "rename";
  initialTitle?: string;
  onSubmit: (title: string, pdf?: CreateDeckPdfOption) => Promise<void>;
  onClose: () => void;
}) {
  const t = useTranslations("decks");
  const tCommon = useTranslations("common");
  const tImport = useTranslations("editor.import");
  const errorText = useErrorText();
  const fileInput = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState(initialTitle);
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pdfError, setPdfError] = useState<string>();
  const [uploadProgress, setUploadProgress] = useState<{ sent: number; total: number } | null>(
    null,
  );
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const heading = mode === "create" ? t("create.title") : t("renameDialog.title");

  function pickPdf(file: File | undefined) {
    if (!file) return;
    const problem = validatePdfFile(file);
    if (problem) {
      setPdfError(tImport(`errors.${problem}`, { size: IMPORT_MAX_MB }));
      return;
    }
    setPdfError(undefined);
    setError(undefined);
    setPdfFile(file);
    // Helpful default name when the user selects a PDF before typing a title.
    if (!title.trim()) {
      const base = file.name
        .replace(/\.pdf$/i, "")
        .trim()
        .slice(0, DECK_TITLE_MAX);
      if (base) setTitle(base);
    }
  }

  let submitLabel = mode === "create" ? t("create.submit") : t("renameDialog.submit");
  if (pending && mode === "create") {
    if (pdfFile && uploadProgress) {
      const percent =
        uploadProgress.total > 0
          ? Math.min(100, Math.round((uploadProgress.sent / uploadProgress.total) * 100))
          : 0;
      submitLabel =
        uploadProgress.total > 0 && uploadProgress.sent >= uploadProgress.total
          ? t("create.checking")
          : t("create.uploading", { percent });
    } else if (pdfFile) {
      submitLabel = t("create.creating");
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = deckTitleSchema.safeParse(title);
    if (!parsed.success) {
      const tooLong = parsed.error.issues.some((issue) => issue.code === "too_big");
      setError(
        tooLong ? t("errors.titleTooLong", { max: DECK_TITLE_MAX }) : t("errors.titleRequired"),
      );
      return;
    }
    setPending(true);
    setError(undefined);
    setPdfError(undefined);
    setUploadProgress(null);
    try {
      await onSubmit(
        parsed.data,
        mode === "create" && pdfFile
          ? {
              file: pdfFile,
              onProgress: (sent, total) => setUploadProgress({ sent, total }),
            }
          : undefined,
      );
    } catch (err) {
      const message = errorText(err, Boolean(mode === "create" && pdfFile));
      if (mode === "create" && pdfFile) setPdfError(message);
      else setError(message);
      setUploadProgress(null);
      setPending(false);
    }
  }

  return (
    <Dialog title={heading} closeLabel={tCommon("close")} onClose={onClose}>
      <form noValidate onSubmit={submit} className="flex flex-col gap-5">
        <Input
          label={t("form.name")}
          value={title}
          maxLength={DECK_TITLE_MAX}
          error={error}
          disabled={pending}
          onChange={(event) => setTitle(event.target.value)}
        />
        {mode === "create" && (
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-neutral-700">{t("create.pdfLabel")}</span>
            {pdfFile ? (
              <div className="flex items-center gap-3 rounded-lg border border-primary-200 bg-primary-50/50 p-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-md bg-primary-100 text-primary-700">
                  <PdfIcon />
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-semibold">{pdfFile.name}</span>
                  <span className="text-xs text-muted">{formatFileSize(pdfFile.size)}</span>
                </span>
                <button
                  type="button"
                  disabled={pending}
                  aria-label={t("create.pdfRemove")}
                  onClick={() => {
                    setPdfFile(null);
                    setPdfError(undefined);
                  }}
                  className="grid size-9 shrink-0 place-items-center rounded-md text-neutral-600 hover:bg-neutral-200/70 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
                >
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={pending}
                onClick={() => fileInput.current?.click()}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  if (!pending) pickPdf(event.dataTransfer.files[0]);
                }}
                className="flex min-h-11 w-full items-center gap-3 rounded-lg border border-dashed border-border bg-background p-3 text-left transition-colors hover:border-primary-500 hover:bg-primary-50 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-60"
              >
                <span className="grid size-10 shrink-0 place-items-center rounded-md bg-neutral-100 text-neutral-700">
                  <PdfIcon />
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-sm font-semibold">{t("create.pdfButton")}</span>
                  <span className="text-xs text-muted">
                    {t("create.pdfHint", { size: IMPORT_MAX_MB })}
                  </span>
                </span>
              </button>
            )}
            <input
              ref={fileInput}
              type="file"
              accept="application/pdf,.pdf"
              hidden
              data-testid="create-deck-pdf-input"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                pickPdf(file);
              }}
            />
            {pdfError && (
              <p
                role="alert"
                className="rounded-lg border border-error-500 bg-error-50 px-3 py-2 text-sm text-error-700"
              >
                {pdfError}
              </p>
            )}
          </div>
        )}
        <div className="flex justify-end gap-2.5">
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {t("form.cancel")}
          </Button>
          <Button type="submit" disabled={pending}>
            {submitLabel}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function PdfIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5M12 17v-6m-3 3 3-3 3 3" />
    </svg>
  );
}

/** Delete with confirm. The deck is hidden, its session results stay (soft delete). */
export function DeleteDeckDialog({
  title,
  onConfirm,
  onClose,
}: {
  title: string;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const t = useTranslations("decks");
  const tCommon = useTranslations("common");
  const errorText = useErrorText();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  async function confirm() {
    setPending(true);
    setError(undefined);
    try {
      await onConfirm();
    } catch (err) {
      setError(errorText(err));
      setPending(false);
    }
  }

  return (
    <Dialog
      title={t("deleteDialog.title", { title })}
      closeLabel={tCommon("close")}
      onClose={onClose}
    >
      <p className="text-muted">{t("deleteDialog.description")}</p>
      {error && (
        <p
          role="alert"
          className="rounded-lg border border-error-500 bg-error-50 px-4 py-3 text-sm text-error-700"
        >
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2.5">
        <Button variant="secondary" onClick={onClose}>
          {t("form.cancel")}
        </Button>
        <Button variant="danger" disabled={pending} onClick={confirm}>
          {t("deleteDialog.confirm")}
        </Button>
      </div>
    </Dialog>
  );
}
