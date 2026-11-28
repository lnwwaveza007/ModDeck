"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { logout } from "@/lib/api/auth";
import { cn } from "@/lib/cn";
import { hardNavigate } from "@/lib/hard-navigate";

/** Signs the host out and returns to the login screen. */
export function LogoutButton({ className }: { className?: string }) {
  const t = useTranslations("auth");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function onClick() {
    setBusy(true);
    setFailed(false);
    try {
      await logout();
      hardNavigate("/login");
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => void onClick()}
      className={cn(
        "inline-flex h-11 items-center gap-1.5 rounded-md px-3 text-sm font-semibold text-neutral-700 hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50",
        failed && "text-error-700",
        className,
      )}
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
        <polyline points="16 17 21 12 16 7" />
        <line x1="21" y1="12" x2="9" y2="12" />
      </svg>
      {busy ? t("loggingOut") : failed ? t("logoutRetry") : t("logout")}
    </button>
  );
}
