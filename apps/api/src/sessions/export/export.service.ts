import { Injectable } from "@nestjs/common";
import { strToU8, zipSync } from "fflate";
import { questionSelect, questionView } from "../../participants/question-view";
import { PrismaService } from "../../prisma/prisma.service";
import { HistoryService } from "../history.service";
import { csvTime, toCsv, type Cell } from "./csv";
import { LABELS, type ExportLang } from "./labels";

/** Who answered: enough for the name, login and student ID columns, nothing more. */
const whoSelect = {
  nickname: true,
  loginType: true,
  status: true,
  user: { select: { studentId: true } },
} as const;

type Who = {
  nickname: string;
  loginType: "sso" | "guest";
  status: "active" | "removed";
  user: { studentId: string | null } | null;
};

export interface SessionExport {
  /** The download name, Thai deck title included. */
  filename: string;
  zip: Uint8Array;
}

/**
 * The export of an ended session (F10, MD-5 §7): one ZIP with polls.csv, wordcloud.csv and
 * questions.csv, read from PostgreSQL after the final flush, like the results page.
 *
 * Privacy (MD-5 §2.4): poll and word cloud rows of a KMUTT participant carry their student ID,
 * guests their nickname only. questions.csv has no participant column at all: an anonymous
 * question shows "Anonymous", and no id is there to match it against the other two files.
 *
 * A removed participant's rows stay, marked "Removed, not counted", and a hidden word is marked
 * the same way: counting the "Counted" rows gives the numbers the room saw (MD-5 §2.5).
 */
@Injectable()
export class ExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly history: HistoryService,
  ) {}

  async export(ownerId: string, sessionId: string, lang: ExportLang): Promise<SessionExport> {
    const session = await this.history.ended(ownerId, sessionId);
    const t = LABELS[lang];

    const [runs, answers, words, questions] = await Promise.all([
      this.prisma.activityRun.findMany({
        where: { sessionId },
        select: {
          id: true,
          activity: { select: { prompt: true, slide: { select: { position: true } } } },
        },
      }),
      this.prisma.answer.findMany({
        where: { activityRun: { sessionId } },
        orderBy: { answeredAt: "asc" },
        select: {
          activityRunId: true,
          participantId: true,
          afterReopen: true,
          answeredAt: true,
          option: { select: { label: true, position: true } },
          participant: { select: whoSelect },
        },
      }),
      this.prisma.wordEntry.findMany({
        where: { activityRun: { sessionId } },
        orderBy: { createdAt: "asc" },
        select: {
          activityRunId: true,
          text: true,
          hidden: true,
          createdAt: true,
          participant: { select: whoSelect },
        },
      }),
      this.prisma.question.findMany({
        where: { sessionId, status: { not: "deleted" } },
        select: questionSelect,
        orderBy: { createdAt: "asc" },
      }),
    ]);

    const runOf = new Map(
      runs.map((run) => [
        run.id,
        { slide: run.activity.slide.position + 1, prompt: run.activity.prompt },
      ]),
    );
    const slideOf = (runId: string) => runOf.get(runId)?.slide ?? 0;
    const who = (p: Who): Cell[] => [
      p.nickname,
      p.loginType === "sso" ? t.kmutt : t.guest,
      // Staff log in with KMUTT too and have no student ID: the cell stays empty.
      p.loginType === "sso" ? (p.user?.studentId ?? "") : "",
    ];

    // A multiple-choice answer is one row per option in the database; one row per person here.
    const votes = new Map<string, Vote>();
    for (const a of answers) {
      const key = `${a.activityRunId}:${a.participantId}`;
      const vote = votes.get(key) ?? {
        runId: a.activityRunId,
        participant: a.participant,
        options: [],
        answeredAt: a.answeredAt,
        afterReopen: false,
      };
      vote.options.push(a.option);
      if (a.answeredAt > vote.answeredAt) vote.answeredAt = a.answeredAt;
      vote.afterReopen ||= a.afterReopen;
      votes.set(key, vote);
    }
    const pollRows = [...votes.values()]
      .sort((a, b) => slideOf(a.runId) - slideOf(b.runId) || +a.answeredAt - +b.answeredAt)
      .map((v): Cell[] => [
        slideOf(v.runId),
        runOf.get(v.runId)?.prompt,
        ...who(v.participant),
        v.options
          .sort((a, b) => a.position - b.position)
          .map((o) => o.label)
          .join("; "),
        csvTime(v.answeredAt),
        v.afterReopen ? t.yes : t.no,
        v.participant.status === "removed" ? t.removed : t.counted,
      ]);

    const wordRows = [...words]
      .sort((a, b) => slideOf(a.activityRunId) - slideOf(b.activityRunId))
      .map((w): Cell[] => [
        slideOf(w.activityRunId),
        runOf.get(w.activityRunId)?.prompt,
        ...who(w.participant),
        w.text,
        csvTime(w.createdAt),
        w.participant.status === "removed" ? t.removed : w.hidden ? t.hiddenWord : t.counted,
      ]);

    // questionView drops the author of an anonymous question, as on every screen.
    const questionRows = questions
      .map(questionView)
      .map((q): Cell[] => [
        q.text,
        q.author ?? t.anonymous,
        q.votes,
        q.status === "deleted" ? "" : t.question[q.status],
        csvTime(new Date(q.createdAt)),
      ]);

    const zip = zipSync(
      {
        "polls.csv": strToU8(toCsv(t.polls, pollRows)),
        "wordcloud.csv": strToU8(toCsv(t.words, wordRows)),
        "questions.csv": strToU8(toCsv(t.questions, questionRows)),
      },
      { level: 6, mtime: new Date() },
    );

    const day = csvTime(session.startedAt).slice(0, 10);
    return { filename: `ModDeck ${fileSafe(session.deck.title)} ${day}.zip`, zip };
  }
}

interface Vote {
  runId: string;
  participant: Who;
  options: { label: string; position: number }[];
  answeredAt: Date;
  afterReopen: boolean;
}

/** A deck title as part of a file name: no characters Windows refuses, not too long. */
function fileSafe(title: string): string {
  const clean = title
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80)
    .trim();
  return clean || "session";
}
