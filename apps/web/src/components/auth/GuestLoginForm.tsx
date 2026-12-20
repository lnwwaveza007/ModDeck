"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { guestLogin } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/client";
import { hardNavigate } from "@/lib/hard-navigate";

export function GuestLoginForm() {
  const t = useTranslations("login.guest");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<"invalidCredentials" | "accountDisabled" | "failed" | null>(
    null,
  );

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setErrorKey(null);
    try {
      await guestLogin({ email: email.trim(), password });
      hardNavigate("/decks");
    } catch (caught: unknown) {
      if (caught instanceof ApiError) {
        if (caught.code === "INVALID_CREDENTIALS" || caught.code === "INVALID_PAYLOAD") {
          setErrorKey("invalidCredentials");
        } else if (caught.code === "ACCOUNT_DISABLED") {
          setErrorKey("accountDisabled");
        } else {
          setErrorKey("failed");
        }
      } else {
        setErrorKey("failed");
      }
      setBusy(false);
    }
  };

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <span className="h-px flex-1 bg-border" aria-hidden="true" />
        <span className="text-xs font-medium text-muted">{t("divider")}</span>
        <span className="h-px flex-1 bg-border" aria-hidden="true" />
      </div>
      {errorKey && (
        <p
          role="alert"
          className="rounded-lg border border-error-500 bg-error-50 px-4 py-3 text-sm text-error-700"
        >
          {t(`errors.${errorKey}`)}
        </p>
      )}
      <Input
        label={t("emailLabel")}
        type="email"
        required
        value={email}
        placeholder={t("emailPlaceholder")}
        onChange={(event) => setEmail(event.target.value)}
        autoComplete="email"
        disabled={busy}
      />
      <Input
        label={t("passwordLabel")}
        type="password"
        required
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        autoComplete="current-password"
        disabled={busy}
      />
      <Button type="submit" variant="secondary" size="lg" fullWidth disabled={busy}>
        {busy ? t("submitting") : t("submit")}
      </Button>
    </form>
  );
}
