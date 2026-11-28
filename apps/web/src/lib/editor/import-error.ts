import { IMPORT_MAX_BYTES } from "@moddeck/shared";
import { ApiError } from "@/lib/api/client";

export const IMPORT_MAX_MB = IMPORT_MAX_BYTES / (1024 * 1024);

export type ImportErrorCodeKey =
  | "not_pdf"
  | "empty"
  | "too_large"
  | "corrupt"
  | "protected"
  | "too_many_pages"
  | "deck_full"
  | "file_expired"
  | "nothing_to_retry"
  | "running"
  | "engine_unavailable"
  | "generic";

const KNOWN_REASONS = new Set<string>([
  "not_pdf",
  "empty",
  "too_large",
  "corrupt",
  "protected",
  "too_many_pages",
  "deck_full",
  "file_expired",
  "nothing_to_retry",
  "running",
  "engine_unavailable",
]);

/** Client-side check before uploading a PDF. Returns an error key or null when valid. */
export function validatePdfFile(file: File): "not_pdf" | "too_large" | null {
  const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
  if (!isPdf) return "not_pdf";
  if (file.size > IMPORT_MAX_BYTES) return "too_large";
  return null;
}

/** Maps a server PDF import error to a translation key under `editor.import.errors`. */
export function resolveImportErrorKey(error: unknown): ImportErrorCodeKey {
  if (error instanceof ApiError) {
    const reason = error.details?.reason;
    if (typeof reason === "string" && KNOWN_REASONS.has(reason)) {
      return reason as ImportErrorCodeKey;
    }
    if (error.code === "IMPORT_RUNNING") return "running";
    if (error.status === 413) return "too_large";
  }
  return "generic";
}
