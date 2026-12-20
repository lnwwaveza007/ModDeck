"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import type { GuestUserView, MeView } from "@moddeck/shared";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import {
  createGuestUser,
  deleteGuestUser,
  getMe,
  listGuestUsers,
  setGuestUserDisabled,
} from "@/lib/api/admin";
import { ApiError } from "@/lib/api/client";

/**
 * Top-right admin tool for managing external (non-KMUTT) Guest User accounts.
 * Visible only to accounts in ADMIN_EMAILS.
 */
export function GuestUsersControl() {
  const t = useTranslations("guestUsers");
  const [me, setMe] = useState<MeView | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let live = true;
    getMe()
      .then((view) => live && setMe(view))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  if (!me?.isAdmin || me.impersonator) return null;

  return (
    <>
      <Button variant="ghost" onClick={() => setOpen(true)}>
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
          <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
          <path d="M16 3.13a4 4 0 0 1 0 7.75" />
        </svg>
        {t("open")}
      </Button>
      {open && <GuestUsersDialog onClose={() => setOpen(false)} />}
    </>
  );
}

type ErrorKey =
  | "load"
  | "emailTaken"
  | "invalidPayload"
  | "create"
  | "update"
  | "sessionLive"
  | "remove";

function GuestUsersDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations("guestUsers");
  const tc = useTranslations("common");
  const [users, setUsers] = useState<GuestUserView[] | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [creating, setCreating] = useState(false);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [errorKey, setErrorKey] = useState<ErrorKey | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    listGuestUsers(controller.signal)
      .then((rows) => {
        setUsers(rows);
        setErrorKey(null);
      })
      .catch((caught: unknown) => {
        if (!(caught instanceof DOMException && caught.name === "AbortError")) {
          setErrorKey("load");
        }
      });
    return () => controller.abort();
  }, []);

  const onCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setCreating(true);
    setErrorKey(null);
    try {
      const created = await createGuestUser({
        displayName: displayName.trim(),
        email: email.trim(),
        password,
      });
      setUsers((prev) => (prev ? [created, ...prev] : [created]));
      setDisplayName("");
      setEmail("");
      setPassword("");
    } catch (caught: unknown) {
      if (caught instanceof ApiError) {
        if (caught.code === "EMAIL_TAKEN") setErrorKey("emailTaken");
        else if (caught.code === "INVALID_PAYLOAD") setErrorKey("invalidPayload");
        else setErrorKey("create");
      } else {
        setErrorKey("create");
      }
    } finally {
      setCreating(false);
    }
  };

  const onToggleDisabled = async (user: GuestUserView) => {
    setPendingId(user.id);
    setConfirmRemoveId(null);
    setErrorKey(null);
    try {
      const updated = await setGuestUserDisabled(user.id, !user.disabledAt);
      setUsers((prev) => prev?.map((item) => (item.id === user.id ? updated : item)) ?? null);
    } catch {
      setErrorKey("update");
    } finally {
      setPendingId(null);
    }
  };

  const onRemove = async (user: GuestUserView) => {
    setPendingId(user.id);
    setErrorKey(null);
    try {
      await deleteGuestUser(user.id);
      setUsers((prev) => prev?.filter((item) => item.id !== user.id) ?? null);
      setConfirmRemoveId(null);
    } catch (caught: unknown) {
      if (caught instanceof ApiError && caught.code === "SESSION_LIVE") {
        setErrorKey("sessionLive");
      } else {
        setErrorKey("remove");
      }
    } finally {
      setPendingId(null);
    }
  };

  return (
    <Dialog title={t("title")} closeLabel={tc("close")} onClose={onClose}>
      <p className="text-sm text-muted">{t("description")}</p>

      {errorKey && (
        <p
          role="alert"
          className="rounded-lg border border-error-500 bg-error-50 px-3 py-2 text-sm text-error-700"
        >
          {t(`errors.${errorKey}`)}
        </p>
      )}

      <form onSubmit={onCreate} className="flex flex-col gap-3 rounded-xl border border-border p-4">
        <h3 className="text-sm font-semibold text-foreground">{t("createTitle")}</h3>
        <Input
          label={t("nameLabel")}
          value={displayName}
          placeholder={t("namePlaceholder")}
          onChange={(event) => setDisplayName(event.target.value)}
          required
          disabled={creating}
        />
        <Input
          label={t("emailLabel")}
          type="email"
          value={email}
          placeholder={t("emailPlaceholder")}
          onChange={(event) => setEmail(event.target.value)}
          required
          disabled={creating}
        />
        <Input
          label={t("passwordLabel")}
          type="password"
          value={password}
          hint={t("passwordHint")}
          onChange={(event) => setPassword(event.target.value)}
          minLength={8}
          required
          disabled={creating}
        />
        <Button type="submit" disabled={creating}>
          {creating ? t("creating") : t("create")}
        </Button>
      </form>

      {users === null ? (
        errorKey !== "load" && <p className="text-sm text-muted">{t("loading")}</p>
      ) : users.length === 0 ? (
        <p className="text-sm text-muted">{t("empty")}</p>
      ) : (
        <ul
          aria-label={t("listLabel")}
          className="-mx-2 flex max-h-72 flex-col divide-y divide-neutral-200 overflow-y-auto"
        >
          {users.map((user) => {
            const disabled = Boolean(user.disabledAt);
            const isPending = pendingId === user.id;
            const confirming = confirmRemoveId === user.id;
            return (
              <li key={user.id} className="flex flex-col gap-2 px-2 py-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-col">
                    <span className="truncate font-semibold">{user.displayName}</span>
                    <span className="truncate text-sm text-muted">{user.email}</span>
                  </div>
                  <span
                    className={
                      disabled
                        ? "shrink-0 rounded-full bg-neutral-200 px-2.5 py-0.5 text-xs font-semibold text-neutral-700"
                        : "shrink-0 rounded-full bg-success-50 px-2.5 py-0.5 text-xs font-semibold text-success-700"
                    }
                  >
                    {disabled ? t("statusDisabled") : t("statusActive")}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="secondary"
                    className="h-9 px-3 text-sm"
                    disabled={isPending}
                    onClick={() => onToggleDisabled(user)}
                  >
                    {disabled ? t("enable") : t("disable")}
                  </Button>
                  {confirming ? (
                    <>
                      <Button
                        variant="danger"
                        className="h-9 px-3 text-sm"
                        disabled={isPending}
                        onClick={() => onRemove(user)}
                      >
                        {t("confirmRemove")}
                      </Button>
                      <Button
                        variant="ghost"
                        className="h-9 px-3 text-sm"
                        disabled={isPending}
                        onClick={() => setConfirmRemoveId(null)}
                      >
                        {t("cancel")}
                      </Button>
                    </>
                  ) : (
                    <Button
                      variant="ghost"
                      className="h-9 px-3 text-sm text-error-700 hover:bg-error-50"
                      disabled={isPending}
                      onClick={() => setConfirmRemoveId(user.id)}
                    >
                      {t("remove")}
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}
