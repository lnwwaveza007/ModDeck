import type { SessionResults, SessionSummary } from "@moddeck/shared";
import { apiFetch, ApiError, errorFromReply, HOST_API_BASE_URL, NETWORK_ERROR } from "./client";

export interface SessionInfo {
  id: string;
  /** null once the session has ended: the PIN goes back to the pool. */
  pin: string | null;
  status: "live" | "host_away" | "ended";
  participantCount: number;
  deck: { title: string };
  joinUrl: string | null;
  /** Server clock in ms when the response was built. */
  serverNow?: number;
}

export const startSession = (deckId: string) =>
  apiFetch<SessionInfo>(`/decks/${deckId}/sessions`, {
    baseUrl: HOST_API_BASE_URL,
    method: "POST",
  });
export const getSession = (id: string) =>
  apiFetch<SessionInfo>(`/sessions/${id}`, { baseUrl: HOST_API_BASE_URL });
/** Ends the session at once. Repeating it is harmless. */
export const endSession = (id: string) =>
  apiFetch<{ status: "ended" }>(`/sessions/${id}`, {
    baseUrl: HOST_API_BASE_URL,
    method: "PATCH",
    body: { status: "ended" },
  });

// Session history (F10). Results exist once the session has ended: 409 SESSION_LIVE before.
export const listSessions = () =>
  apiFetch<SessionSummary[]>("/sessions", { baseUrl: HOST_API_BASE_URL });
export const getSessionResults = (id: string) =>
  apiFetch<SessionResults>(`/sessions/${id}/results`, { baseUrl: HOST_API_BASE_URL });
/** Deletes an ended session for good, with its answers and questions. */
export const deleteSession = (id: string) =>
  apiFetch<void>(`/sessions/${id}`, { baseUrl: HOST_API_BASE_URL, method: "DELETE" });

/**
 * The ZIP of polls.csv, wordcloud.csv and questions.csv for an ended session (F10). `lang` sets
 * the header language. Errors come out as ApiError, like every other call.
 */
export async function exportSession(
  id: string,
  lang: string,
): Promise<{ blob: Blob; filename: string }> {
  let response: Response;
  try {
    response = await fetch(
      `${HOST_API_BASE_URL}/sessions/${id}/export?lang=${encodeURIComponent(lang)}`,
      { credentials: "include", cache: "no-store" },
    );
  } catch {
    throw new ApiError(0, NETWORK_ERROR, "Network request failed");
  }
  if (!response.ok) {
    const data: unknown = await response.json().catch(() => undefined);
    throw errorFromReply(response.status, data);
  }
  const filename =
    downloadName(response.headers.get("Content-Disposition")) ?? "moddeck-session.zip";
  return { blob: await response.blob(), filename };
}

/** The file name from Content-Disposition: the UTF-8 `filename*` first, then plain `filename`. */
export function downloadName(header: string | null): string | null {
  if (!header) return null;
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (utf8) {
    try {
      return decodeURIComponent(utf8[1]);
    } catch {
      // A broken encoding: fall back to the plain name.
    }
  }
  return /filename="([^"]+)"/i.exec(header)?.[1] ?? null;
}
