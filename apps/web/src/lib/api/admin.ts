// Admin tools (impersonation & external Guest User management). Host routes need the login cookie.

import type {
  CreateGuestUserBody,
  GuestUserView,
  ImpersonateBody,
  MeView,
  SetGuestUserStatusBody,
  UserSummary,
} from "@moddeck/shared";
import { HOST_API_BASE_URL, apiFetch } from "./client";

const host = { baseUrl: HOST_API_BASE_URL };

/** Who the app acts as, and the admin behind it while impersonating. 401 when not signed in. */
export const getMe = () => apiFetch<MeView>("/auth/me", host);

/** Admin only: users whose email or name contains `q`. */
export const searchUsers = (q: string, signal?: AbortSignal) =>
  apiFetch<UserSummary[]>("/admin/users", { ...host, query: { q }, signal });

/** Admin only: this login acts as `userId` until stopImpersonating. */
export const startImpersonating = (userId: string) =>
  apiFetch<MeView>("/auth/impersonation", {
    ...host,
    method: "POST",
    body: { userId } satisfies ImpersonateBody,
  });

export const stopImpersonating = () =>
  apiFetch<void>("/auth/impersonation", { ...host, method: "DELETE" });

/** Admin only: list external Guest User accounts. */
export const listGuestUsers = (signal?: AbortSignal) =>
  apiFetch<GuestUserView[]>("/admin/guest-users", { ...host, signal });

/** Admin only: create a new external Guest User account. */
export const createGuestUser = (body: CreateGuestUserBody) =>
  apiFetch<GuestUserView>("/admin/guest-users", {
    ...host,
    method: "POST",
    body,
  });

/** Admin only: disable or re-enable an external Guest User account. */
export const setGuestUserDisabled = (id: string, disabled: boolean) =>
  apiFetch<GuestUserView>(`/admin/guest-users/${encodeURIComponent(id)}`, {
    ...host,
    method: "PATCH",
    body: { disabled } satisfies SetGuestUserStatusBody,
  });

/** Admin only: permanently remove an external Guest User account. */
export const deleteGuestUser = (id: string) =>
  apiFetch<void>(`/admin/guest-users/${encodeURIComponent(id)}`, {
    ...host,
    method: "DELETE",
  });
