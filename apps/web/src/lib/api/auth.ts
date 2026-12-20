// Host authentication REST calls.

import type { GuestLoginBody, MeView } from "@moddeck/shared";
import { HOST_API_BASE_URL, apiFetch } from "./client";

const host = { baseUrl: HOST_API_BASE_URL };

/** Sign in an admin-managed external Guest User with email and password. */
export function guestLogin(body: GuestLoginBody): Promise<MeView> {
  return apiFetch<MeView>("/auth/guest-login", { ...host, method: "POST", body });
}

/** Ends the current host session and clears the session cookie. */
export function logout(): Promise<void> {
  return apiFetch("/auth/logout", { ...host, method: "POST" });
}
