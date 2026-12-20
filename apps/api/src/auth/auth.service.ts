import { Inject, Injectable, Logger } from "@nestjs/common";
import {
  USER_SEARCH_LIMIT,
  type CreateGuestUserBody,
  type GuestLoginBody,
  type GuestUserView,
  type UserSummary,
} from "@moddeck/shared";
import { z } from "zod";
import { ApiException } from "../common/api-error";
import { Prisma } from "../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { AUTH_CONFIG, type AuthConfig, isAdminEmail } from "./auth.config";
import type { AuthUser, EntraIdentity } from "./auth.types";
import { hashPassword, randomToken, sha256Hex, verifyPassword } from "./crypto.util";

const toAuthUser = (u: AuthUser): AuthUser => ({
  id: u.id,
  email: u.email,
  displayName: u.displayName,
  studentId: u.studentId,
  ...(u.accountType ? { accountType: u.accountType } : {}),
});

const toSummary = (u: UserSummary): UserSummary => ({
  id: u.id,
  email: u.email,
  displayName: u.displayName,
});

const toGuestUserView = (u: {
  id: string;
  email: string;
  displayName: string;
  disabledAt: Date | null;
  createdAt: Date;
}): GuestUserView => ({
  id: u.id,
  email: u.email,
  displayName: u.displayName,
  disabledAt: u.disabledAt ? u.disabledAt.toISOString() : null,
  createdAt: u.createdAt.toISOString(),
});

const uuidSchema = z.uuid();

export interface AuthResult {
  /** Who the request acts as: the impersonated user while an admin impersonates. */
  user: AuthUser;
  /** The admin who signed in, only while impersonating. */
  impersonator?: AuthUser;
  renewedExpiresAt?: Date;
}

/**
 * Host logins live in `host_sessions`, separate from room participants: a host
 * signs in before any live session exists.
 */
@Injectable()
export class AuthService {
  private readonly log = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(AUTH_CONFIG) private readonly cfg: AuthConfig,
  ) {}

  /** Create the user on first login, refresh name/email (and student ID if present) after. */
  async upsertUser(identity: EntraIdentity): Promise<AuthUser> {
    const user = await this.prisma.user.upsert({
      where: { ssoSubject: identity.subject },
      create: {
        ssoSubject: identity.subject,
        email: identity.email,
        displayName: identity.displayName,
        studentId: identity.studentId,
      },
      update: {
        email: identity.email,
        displayName: identity.displayName,
        ...(identity.studentId ? { studentId: identity.studentId } : {}),
      },
    });
    return toAuthUser(user);
  }

  /** Random token goes in the cookie; only its SHA-256 hash is stored. */
  async createSession(user: AuthUser): Promise<{ token: string; expiresAt: Date }> {
    const token = randomToken(32);
    const expiresAt = new Date(Date.now() + this.cfg.sessionTtlMs);
    await this.prisma.hostSession.create({
      data: { userId: user.id, tokenHash: sha256Hex(token), expiresAt },
    });
    // Opportunistic cleanup of expired host logins.
    await this.prisma.hostSession.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    return { token, expiresAt };
  }

  /**
   * Returns the user for a valid host login, or null. Slides the expiry forward
   * when less than half the lifetime is left; `renewedExpiresAt` tells the
   * caller to refresh the cookie.
   */
  async authenticate(token: string): Promise<AuthResult | null> {
    const row = await this.prisma.hostSession.findUnique({
      where: { tokenHash: sha256Hex(token) },
      include: { user: true, impersonatedUser: true },
    });
    if (!row) return null;

    const now = Date.now();
    if (row.expiresAt.getTime() <= now || row.user.disabledAt) {
      await this.prisma.hostSession.deleteMany({ where: { id: row.id } });
      return null;
    }

    let renewedExpiresAt: Date | undefined;
    if (row.expiresAt.getTime() - now < this.cfg.sessionTtlMs / 2) {
      renewedExpiresAt = new Date(now + this.cfg.sessionTtlMs);
      await this.prisma.hostSession.update({
        where: { id: row.id },
        data: { expiresAt: renewedExpiresAt, lastSeenAt: new Date(now) },
      });
    }

    const signedIn = toAuthUser(row.user);
    if (row.impersonatedUserId) {
      // The list is checked on every request: an admin taken off ADMIN_EMAILS stops at once.
      if (
        row.impersonatedUser &&
        !row.impersonatedUser.disabledAt &&
        this.isAdmin(signedIn)
      ) {
        return { user: toAuthUser(row.impersonatedUser), impersonator: signedIn, renewedExpiresAt };
      }
      await this.prisma.hostSession.update({
        where: { id: row.id },
        data: { impersonatedUserId: null },
      });
    }
    return { user: signedIn, renewedExpiresAt };
  }

  isAdmin(user: Pick<AuthUser, "email" | "accountType">): boolean {
    if (user.accountType === "guest") return false;
    return isAdminEmail(this.cfg, user.email);
  }

  /** Sign in an admin-managed external Guest User with email and password. */
  async loginGuest(body: GuestLoginBody): Promise<AuthUser> {
    const email = body.email.trim().toLowerCase();
    const user = await this.prisma.user.findFirst({
      where: {
        accountType: "guest",
        email: { equals: email, mode: "insensitive" },
      },
    });
    if (!user?.passwordHash) {
      throw new ApiException(401, "INVALID_CREDENTIALS", "Invalid email or password");
    }
    const valid = await verifyPassword(body.password, user.passwordHash);
    if (!valid) {
      throw new ApiException(401, "INVALID_CREDENTIALS", "Invalid email or password");
    }
    if (user.disabledAt) {
      throw new ApiException(403, "ACCOUNT_DISABLED", "This account has been disabled");
    }
    return toAuthUser(user);
  }

  /** Admin only: list all external Guest User accounts, newest first. */
  async listGuestUsers(): Promise<GuestUserView[]> {
    const users = await this.prisma.user.findMany({
      where: { accountType: "guest" },
      orderBy: { createdAt: "desc" },
      select: { id: true, email: true, displayName: true, disabledAt: true, createdAt: true },
    });
    return users.map(toGuestUserView);
  }

  /** Admin only: create a non-KMUTT Guest User account. */
  async createGuestUser(body: CreateGuestUserBody, admin: AuthUser): Promise<GuestUserView> {
    const email = body.email.trim().toLowerCase();
    const displayName = body.displayName.trim();

    if (isAdminEmail(this.cfg, email)) {
      throw new ApiException(409, "EMAIL_TAKEN", "An account with this email already exists");
    }

    const existing = await this.prisma.user.findFirst({
      where: { email: { equals: email, mode: "insensitive" } },
      select: { id: true },
    });
    if (existing) {
      throw new ApiException(409, "EMAIL_TAKEN", "An account with this email already exists");
    }

    const passwordHash = await hashPassword(body.password);
    try {
      const created = await this.prisma.user.create({
        data: {
          email,
          displayName,
          accountType: "guest",
          passwordHash,
        },
        select: { id: true, email: true, displayName: true, disabledAt: true, createdAt: true },
      });
      this.log.warn(`Admin ${admin.email} (${admin.id}) created guest user ${email} (${created.id})`);
      return toGuestUserView(created);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        throw new ApiException(409, "EMAIL_TAKEN", "An account with this email already exists");
      }
      throw err;
    }
  }

  /** Admin only: disable or re-enable a Guest User account. Disabling revokes active logins. */
  async setGuestUserDisabled(
    id: string,
    disabled: boolean,
    admin: AuthUser,
  ): Promise<GuestUserView> {
    if (!uuidSchema.safeParse(id).success) {
      throw new ApiException(404, "NOT_FOUND", "Guest user not found");
    }
    const target = await this.prisma.user.findUnique({ where: { id } });
    if (!target) throw new ApiException(404, "NOT_FOUND", "Guest user not found");
    if (target.accountType !== "guest") {
      throw new ApiException(
        422,
        "NOT_A_GUEST_USER",
        "Only guest user accounts can be disabled or enabled here",
      );
    }

    const updated = disabled
      ? await this.prisma.$transaction(async (tx) => {
          const row = await tx.user.update({
            where: { id },
            data: { disabledAt: new Date() },
            select: { id: true, email: true, displayName: true, disabledAt: true, createdAt: true },
          });
          await tx.hostSession.deleteMany({ where: { userId: id } });
          await tx.hostSession.updateMany({
            where: { impersonatedUserId: id },
            data: { impersonatedUserId: null },
          });
          return row;
        })
      : await this.prisma.user.update({
          where: { id },
          data: { disabledAt: null },
          select: { id: true, email: true, displayName: true, disabledAt: true, createdAt: true },
        });

    this.log.warn(
      `Admin ${admin.email} (${admin.id}) ${disabled ? "disabled" : "enabled"} guest user ${target.email} (${id})`,
    );
    return toGuestUserView(updated);
  }

  /** Admin only: permanently remove a Guest User account and its owned resources. */
  async deleteGuestUser(id: string, admin: AuthUser): Promise<void> {
    if (!uuidSchema.safeParse(id).success) {
      throw new ApiException(404, "NOT_FOUND", "Guest user not found");
    }
    const target = await this.prisma.user.findUnique({ where: { id } });
    if (!target) throw new ApiException(404, "NOT_FOUND", "Guest user not found");
    if (target.accountType !== "guest") {
      throw new ApiException(
        422,
        "NOT_A_GUEST_USER",
        "Only guest user accounts can be removed here",
      );
    }

    const liveSession = await this.prisma.session.findFirst({
      where: { ownerId: id, status: { in: ["live", "host_away"] } },
      select: { id: true },
    });
    if (liveSession) {
      throw new ApiException(
        409,
        "SESSION_LIVE",
        "End the guest user's active session before removing the account",
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.hostSession.deleteMany({ where: { userId: id } });
      await tx.hostSession.updateMany({
        where: { impersonatedUserId: id },
        data: { impersonatedUserId: null },
      });
      await tx.session.deleteMany({ where: { ownerId: id } });
      await tx.deck.deleteMany({ where: { ownerId: id } });
      await tx.user.delete({ where: { id } });
    });

    this.log.warn(`Admin ${admin.email} (${admin.id}) removed guest user ${target.email} (${id})`);
  }

  /** Admin user picker: active users whose email or name contains `query`, case-insensitive. */
  async searchUsers(query: string): Promise<UserSummary[]> {
    const q = query.trim();
    const users = await this.prisma.user.findMany({
      where: q
        ? {
            disabledAt: null,
            OR: [
              { email: { contains: q, mode: "insensitive" } },
              { displayName: { contains: q, mode: "insensitive" } },
            ],
          }
        : { disabledAt: null },
      orderBy: [{ displayName: "asc" }, { email: "asc" }],
      take: USER_SEARCH_LIMIT,
      select: { id: true, email: true, displayName: true },
    });
    return users.map(toSummary);
  }

  /**
   * The login of `token` acts as `targetId` from the next request on. The caller checks that
   * `admin` (the signed-in account, not who it impersonates now) is an admin.
   */
  async startImpersonation(token: string, admin: AuthUser, targetId: string): Promise<AuthUser> {
    if (targetId === admin.id) {
      throw new ApiException(422, "INVALID_PAYLOAD", "You cannot impersonate yourself");
    }
    const target = await this.prisma.user.findUnique({ where: { id: targetId } });
    if (!target) throw new ApiException(404, "NOT_FOUND", "User not found");
    if (target.disabledAt) {
      throw new ApiException(422, "ACCOUNT_DISABLED", "Cannot impersonate a disabled account");
    }

    const { count } = await this.prisma.hostSession.updateMany({
      where: { tokenHash: sha256Hex(token), userId: admin.id },
      data: { impersonatedUserId: target.id },
    });
    if (count === 0) throw new ApiException(401, "UNAUTHORIZED", "Host login has expired");

    this.log.warn(`Admin ${admin.email} (${admin.id}) impersonates ${target.email} (${target.id})`);
    return toAuthUser(target);
  }

  /** Back to the admin's own account. A no-op when the login does not impersonate. */
  async stopImpersonation(token: string): Promise<void> {
    const row = await this.prisma.hostSession.findUnique({
      where: { tokenHash: sha256Hex(token) },
      include: { user: true },
    });
    if (!row?.impersonatedUserId) return;
    await this.prisma.hostSession.update({
      where: { id: row.id },
      data: { impersonatedUserId: null },
    });
    this.log.warn(
      `Admin ${row.user.email} (${row.userId}) stops impersonating ${row.impersonatedUserId}`,
    );
  }

  async revoke(token: string): Promise<void> {
    await this.prisma.hostSession.deleteMany({ where: { tokenHash: sha256Hex(token) } });
  }
}
