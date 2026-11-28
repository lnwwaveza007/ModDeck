// Host authentication REST calls.

import { HOST_API_BASE_URL, apiFetch } from "./client";

const host = { baseUrl: HOST_API_BASE_URL };

/** Ends the current host session and clears the session cookie. */
export function logout(): Promise<void> {
  return apiFetch("/auth/logout", { ...host, method: "POST" });
}
