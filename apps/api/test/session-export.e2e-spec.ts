// Session export end to end (F10): the ZIP of polls.csv, wordcloud.csv and questions.csv for an
// ended session. Real Postgres and Redis.

import { randomBytes, randomUUID } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { strFromU8, unzipSync } from "fflate";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { setupApp } from "../src/app.setup";
import { AuthService } from "../src/auth/auth.service";
import { PrismaService } from "../src/prisma/prisma.service";
import { hashToken } from "../src/realtime/participant-token";

jest.setTimeout(60_000);

const SUBJECT = "e2e-export-host";
const OTHER_SUBJECT = "e2e-export-other-host";
const STUDENT_SUBJECT = "e2e-export-student";
const STUDENT_ID = "64070999";

/** Parses one CSV file of the export: checks the BOM and CRLF, then splits quoted cells. */
function parseCsv(bytes: Uint8Array): string[][] {
  // UTF-8 byte order mark: Excel reads the file as UTF-8 only with it.
  expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
  expect(text.endsWith("\r\n")).toBe(true);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const body = text.slice(1);
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quoted && c === '"' && body[i + 1] === '"') {
      cell += '"';
      i++;
    } else if (c === '"') {
      quoted = !quoted;
    } else if (quoted) {
      cell += c;
    } else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\r" && body[i + 1] === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      i++;
    } else {
      cell += c;
    }
  }
  return rows;
}

describe("Session export (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let host: { id: string; cookie: string };
  let other: { id: string; cookie: string };
  let studentUserId: string;

  async function cleanup() {
    const users = await prisma.user.findMany({
      where: { ssoSubject: { in: [SUBJECT, OTHER_SUBJECT, STUDENT_SUBJECT] } },
    });
    const ownerId = { in: users.map((u) => u.id) };
    await prisma.session.deleteMany({ where: { ownerId } });
    await prisma.deck.deleteMany({ where: { ownerId } });
    await prisma.user.deleteMany({ where: { id: ownerId } });
  }

  const api = () => request(app.getHttpServer());
  const as = (r: request.Test, who = host) => r.set("Cookie", who.cookie);
  const binary = (res: request.Response, done: (err: Error | null, body: Buffer) => void) => {
    const chunks: Buffer[] = [];
    res.on("data", (c: Buffer) => chunks.push(c));
    res.on("end", () => done(null, Buffer.concat(chunks)));
  };

  async function participant(
    sessionId: string,
    nickname: string,
    sso = false,
    status: "active" | "removed" = "active",
  ) {
    return prisma.participant.create({
      data: {
        sessionId,
        loginType: sso ? "sso" : "guest",
        userId: sso ? studentUserId : null,
        nickname,
        status,
        tokenHash: hashToken(randomBytes(32).toString("base64url")),
        tokenExpiresAt: new Date(Date.now() + 8 * 3600_000),
      },
    });
  }

  /** A session with a multiple-choice poll, a word cloud and Q&A, the answers in PostgreSQL. */
  async function pastSession(title = "บทที่ 1: Export") {
    const d = await prisma.deck.create({
      data: {
        ownerId: host.id,
        title,
        slides: {
          create: [
            {
              position: 0,
              kind: "poll",
              activity: {
                create: {
                  type: "poll",
                  prompt: "เลือกภาษา",
                  multipleChoice: true,
                  options: {
                    create: [
                      { position: 0, label: "ไทย" },
                      { position: 1, label: "English" },
                    ],
                  },
                },
              },
            },
            {
              position: 1,
              kind: "word_cloud",
              activity: { create: { type: "word_cloud", prompt: "One word?" } },
            },
          ],
        },
      },
      include: {
        slides: {
          orderBy: { position: "asc" },
          include: { activity: { include: { options: { orderBy: { position: "asc" } } } } },
        },
      },
    });
    const res = await as(api().post(`/decks/${d.id}/sessions`)).expect(201);
    const sessionId = (res.body as { id: string }).id;
    const poll = d.slides[0].activity!;
    const cloud = d.slides[1].activity!;
    const [thai, english] = poll.options;

    const student = await participant(sessionId, "Somchai Jaidee", true);
    const guest = await participant(sessionId, '=HYPERLINK("http://evil","x")');
    const removed = await participant(sessionId, "Gone", false, "removed");

    const pollRun = await prisma.activityRun.create({
      data: { sessionId, activityId: poll.id, state: "closed", firstOpenedAt: new Date() },
    });
    const cloudRun = await prisma.activityRun.create({
      data: { sessionId, activityId: cloud.id, state: "closed", firstOpenedAt: new Date() },
    });
    const t0 = new Date("2026-11-27T07:00:00Z");
    const later = new Date("2026-11-27T07:01:00Z");
    await prisma.answer.createMany({
      data: [
        {
          activityRunId: pollRun.id,
          participantId: student.id,
          optionId: english.id,
          answeredAt: t0,
        },
        {
          activityRunId: pollRun.id,
          participantId: student.id,
          optionId: thai.id,
          answeredAt: later,
          afterReopen: true,
        },
        { activityRunId: pollRun.id, participantId: guest.id, optionId: thai.id, answeredAt: t0 },
        {
          activityRunId: pollRun.id,
          participantId: removed.id,
          optionId: english.id,
          answeredAt: t0,
        },
      ],
    });
    const word = (participantId: string, text: string, hidden = false) => ({
      id: randomUUID(),
      activityRunId: cloudRun.id,
      participantId,
      text,
      normalizedText: text.toLowerCase(),
      hidden,
      createdAt: t0,
    });
    await prisma.wordEntry.createMany({
      data: [word(student.id, "สนุก"), word(guest.id, "rude", true), word(removed.id, "spam")],
    });

    const ask = (participantId: string, text: string, anonymous: boolean, status = "visible") =>
      prisma.question.create({
        data: {
          sessionId,
          participantId,
          text,
          anonymous,
          status: status as "visible" | "answered" | "hidden" | "deleted",
        },
      });
    const secret = await ask(student.id, "-ถามแบบไม่ระบุชื่อ", true);
    await ask(guest.id, "Signed ask", false, "answered");
    await ask(guest.id, "Deleted ask", false, "deleted");
    await prisma.questionVote.create({ data: { questionId: secret.id, participantId: guest.id } });

    return { sessionId, student };
  }

  const end = (sessionId: string) =>
    as(api().patch(`/sessions/${sessionId}`))
      .send({ status: "ended" })
      .expect(200);

  async function download(sessionId: string, lang?: string) {
    const res = await as(api().get(`/sessions/${sessionId}/export`))
      .query(lang ? { lang } : {})
      .buffer(true)
      .parse(binary)
      .expect(200);
    const files = unzipSync(new Uint8Array(res.body as Buffer));
    const csv = (name: string) => parseCsv(files[name]);
    return { res, names: Object.keys(files).sort(), raw: files, csv };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: ["error"] });
    await setupApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    await cleanup();
    const auth = app.get(AuthService);
    const login = async (subject: string) => {
      const user = await auth.upsertUser({
        subject,
        email: `${subject}@kmutt.ac.th`,
        displayName: subject,
        studentId: null,
      });
      const { token } = await auth.createSession(user);
      return { id: user.id, cookie: `host_session=${encodeURIComponent(token)}` };
    };
    host = await login(SUBJECT);
    other = await login(OTHER_SUBJECT);
    studentUserId = (
      await auth.upsertUser({
        subject: STUDENT_SUBJECT,
        email: `${STUDENT_SUBJECT}@kmutt.ac.th`,
        displayName: "Somchai Jaidee",
        studentId: STUDENT_ID,
      })
    ).id;
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  it("refuses while the session is open, then sends a ZIP of three CSV files", async () => {
    const s = await pastSession();
    const live = await as(api().get(`/sessions/${s.sessionId}/export`)).expect(409);
    expect(live.body.error.code).toBe("SESSION_LIVE");

    await end(s.sessionId);
    const { res, names } = await download(s.sessionId);
    expect(res.headers["content-type"]).toBe("application/zip");
    expect(res.headers["cache-control"]).toBe("no-store");
    const disposition = res.headers["content-disposition"] as string;
    expect(disposition).toMatch(/^attachment; filename="ModDeck _ 1 Export \d{4}-\d\d-\d\d\.zip"/);
    expect(decodeURIComponent(disposition.split("UTF-8''")[1])).toMatch(
      /^ModDeck บทที่ 1 Export \d{4}-\d\d-\d\d\.zip$/,
    );
    expect(names).toEqual(["polls.csv", "questions.csv", "wordcloud.csv"]);
  });

  it("puts the student ID on KMUTT rows only, one row per person, removed rows marked", async () => {
    const s = await pastSession();
    await end(s.sessionId);
    const { csv } = await download(s.sessionId);

    expect(csv("polls.csv")).toEqual([
      [
        "Slide",
        "Question",
        "Name",
        "Login",
        "Student ID",
        "Answer",
        "Answered at",
        "After reopen",
        "Status",
      ],
      // The guest's nickname is a formula: it comes back as text.
      [
        "1",
        "เลือกภาษา",
        `'=HYPERLINK("http://evil","x")`,
        "Guest",
        "",
        "ไทย",
        "2026-11-27 14:00:00",
        "No",
        "Counted",
      ],
      [
        "1",
        "เลือกภาษา",
        "Gone",
        "Guest",
        "",
        "English",
        "2026-11-27 14:00:00",
        "No",
        "Removed, not counted",
      ],
      // Two options, in option order; the time and the reopen flag of the last one.
      [
        "1",
        "เลือกภาษา",
        "Somchai Jaidee",
        "KMUTT",
        STUDENT_ID,
        "ไทย; English",
        "2026-11-27 14:01:00",
        "Yes",
        "Counted",
      ],
    ]);

    expect(csv("wordcloud.csv")).toEqual([
      ["Slide", "Question", "Name", "Login", "Student ID", "Word", "Sent at", "Status"],
      [
        "2",
        "One word?",
        "Somchai Jaidee",
        "KMUTT",
        STUDENT_ID,
        "สนุก",
        "2026-11-27 14:00:00",
        "Counted",
      ],
      [
        "2",
        "One word?",
        `'=HYPERLINK("http://evil","x")`,
        "Guest",
        "",
        "rude",
        "2026-11-27 14:00:00",
        "Hidden, not counted",
      ],
      [
        "2",
        "One word?",
        "Gone",
        "Guest",
        "",
        "spam",
        "2026-11-27 14:00:00",
        "Removed, not counted",
      ],
    ]);
  });

  it("never gives the author of an anonymous question, by name, ID or participant", async () => {
    const s = await pastSession();
    await end(s.sessionId);
    const { csv, raw } = await download(s.sessionId);

    const rows = csv("questions.csv");
    expect(rows[0]).toEqual(["Question", "Author", "Upvotes", "Status", "Asked at"]);
    // Deleted questions are left out; the leading "-" is escaped.
    expect(rows.slice(1).map((r) => r.slice(0, 4))).toEqual([
      ["'-ถามแบบไม่ระบุชื่อ", "Anonymous", "1", "Open"],
      ["Signed ask", `'=HYPERLINK("http://evil","x")`, "0", "Answered"],
    ]);
    const questions = strFromU8(raw["questions.csv"]);
    expect(questions).not.toContain("Somchai");
    expect(questions).not.toContain(STUDENT_ID);
    expect(questions).not.toContain(s.student.id);
  });

  it("writes Thai headers for lang=th", async () => {
    const s = await pastSession();
    await end(s.sessionId);
    const { csv } = await download(s.sessionId, "th");
    expect(csv("polls.csv")[0]).toContain("รหัสนักศึกษา");
    expect(csv("questions.csv")[1][1]).toBe("ไม่ระบุชื่อ");
  });

  it("hides another host's session and asks a logged-out host to log in", async () => {
    const s = await pastSession();
    await end(s.sessionId);
    await as(api().get(`/sessions/${s.sessionId}/export`), other).expect(404);
    await as(api().get(`/sessions/not-a-uuid/export`)).expect(404);
    await api().get(`/sessions/${s.sessionId}/export`).expect(401);
  });
});
