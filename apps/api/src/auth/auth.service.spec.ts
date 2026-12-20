import { loadAuthConfig, parseAdminEmails } from "./auth.config";
import { AuthService } from "./auth.service";
import { hashPassword, verifyPassword } from "./crypto.util";
import type { PrismaService } from "../prisma/prisma.service";
import { ApiException } from "../common/api-error";

const GUEST_ID = "019a1234-5678-7abc-8def-0123456789ab";
const SSO_ID = "019a1234-5678-7abc-8def-0123456789ac";

const admin = {
  id: "a1",
  email: "admin@kmutt.ac.th",
  displayName: "Admin",
  studentId: null,
};
const host = { id: "h1", email: "host@kmutt.ac.th", displayName: "Host", studentId: null };

function setup(adminEmails = "Admin@kmutt.ac.th") {
  const hostSession = {
    findUnique: jest.fn(),
    update: jest.fn().mockResolvedValue({}),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
  };
  const user = {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn().mockResolvedValue([]),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  };
  const session = {
    findFirst: jest.fn().mockResolvedValue(null),
    deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
  };
  const deck = {
    deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
  };
  const tx = { hostSession, user, session, deck };
  const prisma = {
    hostSession,
    user,
    session,
    deck,
    $transaction: jest.fn((fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
  } as unknown as PrismaService;
  const cfg = loadAuthConfig({ ADMIN_EMAILS: adminEmails });
  return { service: new AuthService(prisma, cfg), hostSession, user, session, deck };
}

const row = (impersonatedUser: typeof host | null) => ({
  id: "row1",
  userId: admin.id,
  expiresAt: new Date(Date.now() + 8 * 60 * 60 * 1000),
  user: admin,
  impersonatedUserId: impersonatedUser?.id ?? null,
  impersonatedUser,
});

describe("parseAdminEmails", () => {
  it("lowercases, trims and drops empty entries", () => {
    expect([...parseAdminEmails(" A@kmutt.ac.th,, b@mail.kmutt.ac.th ,")]).toEqual([
      "a@kmutt.ac.th",
      "b@mail.kmutt.ac.th",
    ]);
    expect(parseAdminEmails(undefined).size).toBe(0);
  });
});

describe("AuthService impersonation", () => {
  it("acts as the impersonated user and keeps the admin as impersonator", async () => {
    const { service, hostSession } = setup();
    hostSession.findUnique.mockResolvedValue(row(host));
    await expect(service.authenticate("tok")).resolves.toEqual({
      user: host,
      impersonator: admin,
      renewedExpiresAt: undefined,
    });
    expect(hostSession.update).not.toHaveBeenCalled();
  });

  it("drops the impersonation once the admin is off the list", async () => {
    const { service, hostSession } = setup("");
    hostSession.findUnique.mockResolvedValue(row(host));
    await expect(service.authenticate("tok")).resolves.toEqual({
      user: admin,
      renewedExpiresAt: undefined,
    });
    expect(hostSession.update).toHaveBeenCalledWith({
      where: { id: "row1" },
      data: { impersonatedUserId: null },
    });
  });

  it("refuses to impersonate yourself or a user that does not exist", async () => {
    const { service, user } = setup();
    await expect(service.startImpersonation("tok", admin, admin.id)).rejects.toBeInstanceOf(
      ApiException,
    );
    user.findUnique.mockResolvedValue(null);
    await expect(service.startImpersonation("tok", admin, "missing")).rejects.toMatchObject({
      status: 404,
    });
  });

  it("only changes the caller's own login row", async () => {
    const { service, user, hostSession } = setup();
    user.findUnique.mockResolvedValue({ ...host, ssoSubject: "s" });
    await expect(service.startImpersonation("tok", admin, host.id)).resolves.toEqual(host);
    expect(hostSession.updateMany).toHaveBeenCalledWith({
      where: { tokenHash: expect.any(String), userId: admin.id },
      data: { impersonatedUserId: host.id },
    });
  });

  it("checks the admin list case-insensitively and never treats guests as admins", () => {
    const { service } = setup();
    expect(service.isAdmin({ email: "ADMIN@kmutt.ac.th" })).toBe(true);
    expect(service.isAdmin({ email: "ADMIN@kmutt.ac.th", accountType: "guest" })).toBe(false);
    expect(service.isAdmin({ email: "host@kmutt.ac.th" })).toBe(false);
  });
});

describe("AuthService guest user accounts", () => {
  it("hashes and verifies passwords with scrypt", async () => {
    const hashed = await hashPassword("super-secret-123");
    expect(hashed).toMatch(/^scrypt\$[0-9a-f]+\$[0-9a-f]+$/);
    await expect(verifyPassword("super-secret-123", hashed)).resolves.toBe(true);
    await expect(verifyPassword("wrong-password", hashed)).resolves.toBe(false);
    await expect(verifyPassword("super-secret-123", "malformed")).resolves.toBe(false);
  });

  it("creates a guest user with normalized email and hashed password", async () => {
    const { service, user } = setup();
    const createdAt = new Date("2026-12-20T14:00:00.000Z");
    user.findFirst.mockResolvedValue(null);
    user.create.mockResolvedValue({
      id: GUEST_ID,
      email: "guest@acme.com",
      displayName: "Jane Doe",
      disabledAt: null,
      createdAt,
    });

    const result = await service.createGuestUser(
      { email: " Guest@Acme.com ", displayName: " Jane Doe ", password: "password123" },
      admin,
    );

    expect(result).toEqual({
      id: GUEST_ID,
      email: "guest@acme.com",
      displayName: "Jane Doe",
      disabledAt: null,
      createdAt: createdAt.toISOString(),
    });
    expect(user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          email: "guest@acme.com",
          displayName: "Jane Doe",
          accountType: "guest",
          passwordHash: expect.stringMatching(/^scrypt\$/),
        }),
      }),
    );
  });

  it("rejects duplicate or admin emails when creating a guest user", async () => {
    const { service, user } = setup();
    await expect(
      service.createGuestUser(
        { email: "admin@kmutt.ac.th", displayName: "Fake Admin", password: "password123" },
        admin,
      ),
    ).rejects.toMatchObject({ status: 409 });

    user.findFirst.mockResolvedValue({ id: "existing" });
    await expect(
      service.createGuestUser(
        { email: "taken@acme.com", displayName: "Dup", password: "password123" },
        admin,
      ),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("signs in an active guest user and rejects invalid password or disabled account", async () => {
    const { service, user } = setup();
    const passwordHash = await hashPassword("password123");

    user.findFirst.mockResolvedValue({
      id: GUEST_ID,
      email: "guest@acme.com",
      displayName: "Jane Doe",
      studentId: null,
      accountType: "guest",
      passwordHash,
      disabledAt: null,
    });

    await expect(
      service.loginGuest({ email: "GUEST@acme.com", password: "password123" }),
    ).resolves.toEqual({
      id: GUEST_ID,
      email: "guest@acme.com",
      displayName: "Jane Doe",
      studentId: null,
      accountType: "guest",
    });

    await expect(
      service.loginGuest({ email: "guest@acme.com", password: "wrong" }),
    ).rejects.toMatchObject({ status: 401 });

    user.findFirst.mockResolvedValue({
      id: GUEST_ID,
      email: "guest@acme.com",
      displayName: "Jane Doe",
      studentId: null,
      accountType: "guest",
      passwordHash,
      disabledAt: new Date(),
    });

    await expect(
      service.loginGuest({ email: "guest@acme.com", password: "password123" }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("rejects and cleans up host sessions belonging to a disabled user", async () => {
    const { service, hostSession } = setup();
    hostSession.findUnique.mockResolvedValue({
      id: "row-disabled",
      userId: GUEST_ID,
      expiresAt: new Date(Date.now() + 60_000),
      user: {
        id: GUEST_ID,
        email: "guest@acme.com",
        displayName: "Jane",
        studentId: null,
        accountType: "guest",
        disabledAt: new Date(),
      },
      impersonatedUserId: null,
      impersonatedUser: null,
    });

    await expect(service.authenticate("tok")).resolves.toBeNull();
    expect(hostSession.deleteMany).toHaveBeenCalledWith({ where: { id: "row-disabled" } });
  });

  it("disables a guest user and revokes active host sessions, and refuses SSO accounts", async () => {
    const { service, user, hostSession } = setup();
    const now = new Date("2026-12-20T14:00:00.000Z");

    user.findUnique.mockResolvedValue({
      id: SSO_ID,
      email: "host@kmutt.ac.th",
      accountType: "sso",
    });
    await expect(service.setGuestUserDisabled(SSO_ID, true, admin)).rejects.toMatchObject({
      status: 422,
    });

    user.findUnique.mockResolvedValue({
      id: GUEST_ID,
      email: "guest@acme.com",
      accountType: "guest",
    });
    user.update.mockResolvedValue({
      id: GUEST_ID,
      email: "guest@acme.com",
      displayName: "Jane",
      disabledAt: now,
      createdAt: now,
    });

    const updated = await service.setGuestUserDisabled(GUEST_ID, true, admin);
    expect(updated.disabledAt).toBe(now.toISOString());
    expect(hostSession.deleteMany).toHaveBeenCalledWith({ where: { userId: GUEST_ID } });
    expect(hostSession.updateMany).toHaveBeenCalledWith({
      where: { impersonatedUserId: GUEST_ID },
      data: { impersonatedUserId: null },
    });
  });

  it("removes a guest user and owned resources, blocking when a live session exists", async () => {
    const { service, user, session, deck, hostSession } = setup();

    user.findUnique.mockResolvedValue({
      id: GUEST_ID,
      email: "guest@acme.com",
      accountType: "guest",
    });
    session.findFirst.mockResolvedValue({ id: "live-1" });
    await expect(service.deleteGuestUser(GUEST_ID, admin)).rejects.toMatchObject({ status: 409 });

    session.findFirst.mockResolvedValue(null);
    await service.deleteGuestUser(GUEST_ID, admin);

    expect(hostSession.deleteMany).toHaveBeenCalledWith({ where: { userId: GUEST_ID } });
    expect(session.deleteMany).toHaveBeenCalledWith({ where: { ownerId: GUEST_ID } });
    expect(deck.deleteMany).toHaveBeenCalledWith({ where: { ownerId: GUEST_ID } });
    expect(user.delete).toHaveBeenCalledWith({ where: { id: GUEST_ID } });
  });
});
