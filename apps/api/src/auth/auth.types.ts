import type { Request } from "express";
import type { UserAccountType } from "@moddeck/shared";

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  studentId: string | null;
  accountType?: UserAccountType;
}

/** Identity extracted from a validated Entra ID token. */
export interface EntraIdentity {
  subject: string; // Entra object ID (oid)
  email: string;
  displayName: string;
  studentId: string | null;
}

/** `user` is who the request acts as; `impersonator` is the admin behind it while impersonating. */
export type AuthedRequest = Request & { user?: AuthUser; impersonator?: AuthUser };
