// Presenter control (single-screen host view) and the audience screen: REST shapes for running a
// live session, and the activity state machine both sides check.

import { z } from "zod";
import type { ActivityRunState, SessionStatus } from "./events";
import type { LiveQuestion } from "./participants";
import { SLIDE_IMAGE_REF_PATTERN, type ActivitySlideKind, type SlideDto } from "./slides";
import { WORD_ENTRIES_MAX, WORD_ENTRIES_MIN, type WordCloudTally, type WordCount } from "./words";

// ---- Activity controls ------------------------------------------------------

// What the host can press on an activity. An activity starts only when the host presses Start:
// showing its slide never starts it.
export const ACTIVITY_ACTIONS = [
  "start",
  "stop",
  "show_results",
  "hide_results",
  "reopen",
] as const;
export type ActivityAction = (typeof ACTIVITY_ACTIONS)[number];

// From which states each action is allowed, and the state it leads to (MD-5 §7.1).
export const ACTIVITY_TRANSITIONS: Record<
  ActivityAction,
  { from: readonly ActivityRunState[]; to: ActivityRunState }
> = {
  start: { from: ["draft"], to: "live" },
  stop: { from: ["live"], to: "closed" },
  show_results: { from: ["live", "closed"], to: "results_shown" },
  hide_results: { from: ["results_shown"], to: "closed" },
  reopen: { from: ["closed", "results_shown"], to: "live" },
};

/** The state after `action`, or null when the action is not allowed from `state`. */
export function nextActivityState(
  state: ActivityRunState,
  action: ActivityAction,
): ActivityRunState | null {
  const transition = ACTIVITY_TRANSITIONS[action];
  return transition.from.includes(state) ? transition.to : null;
}

/** The buttons the presenter shows for an activity in this state, in display order. */
export function availableActivityActions(state: ActivityRunState): ActivityAction[] {
  return ACTIVITY_ACTIONS.filter((action) => nextActivityState(state, action) !== null);
}

// Countdown timer for an activity. The host picks a duration on Start or Reopen; at zero the
// server stops the activity by itself.
export const ACTIVITY_TIMER_MIN_SECONDS = 5;
export const ACTIVITY_TIMER_MAX_SECONDS = 60 * 60;
export const ACTIVITY_TIMER_PRESETS = [30, 60, 120, 300] as const;

// PATCH /sessions/{sessionId}/activities/{activityId}. `durationSeconds` starts a countdown and
// only goes with start or reopen; without it the activity runs until the host stops it.
export const activityActionBodySchema = z
  .object({
    action: z.enum(ACTIVITY_ACTIONS),
    durationSeconds: z
      .int()
      .min(ACTIVITY_TIMER_MIN_SECONDS)
      .max(ACTIVITY_TIMER_MAX_SECONDS)
      .optional(),
  })
  .refine(
    (body) =>
      body.durationSeconds === undefined || body.action === "start" || body.action === "reopen",
    { message: "durationSeconds goes with start or reopen only", path: ["durationSeconds"] },
  );
export type ActivityActionBody = z.infer<typeof activityActionBodySchema>;

// ---- Activity wording -------------------------------------------------------

export const ACTIVITY_PROMPT_MAX = 300;
export const POLL_OPTION_LABEL_MAX = 120;
export const POLL_OPTIONS_MIN = 2;
export const POLL_OPTIONS_MAX = 15;

// PATCH /decks/{deckId}/slides/{slideId}/activity: the wording of a poll or word cloud.
// `options` is the whole list in order (polls only): an option with an `id` keeps it, one
// without is new, and a missing id is removed. `maxEntries` is how many words each student may
// send (word clouds only). Once the activity has started in a session that is still open, only
// the wording can change: the same options in the same order, and the same entry limit.
export const activityWordingBodySchema = z.object({
  prompt: z.string().trim().min(1).max(ACTIVITY_PROMPT_MAX),
  maxEntries: z.int().min(WORD_ENTRIES_MIN).max(WORD_ENTRIES_MAX).optional(),
  // Uploaded through POST /decks/{deckId}/slide-images. null removes it; missing keeps it.
  imageRef: z.string().regex(SLIDE_IMAGE_REF_PATTERN).nullable().optional(),
  // On: the picture stays next to the answers after the start. Missing keeps it.
  imageWithResults: z.boolean().optional(),
  options: z
    .array(
      z.object({
        id: z.uuid().optional(),
        label: z.string().trim().min(1).max(POLL_OPTION_LABEL_MAX),
      }),
    )
    .max(POLL_OPTIONS_MAX)
    // A repeated id would make one option stand for two, and the server would then drop the poll
    // below POLL_OPTIONS_MIN without noticing.
    .refine(
      (options) => {
        const ids = options.flatMap((option) => (option.id ? [option.id] : []));
        return new Set(ids).size === ids.length;
      },
      { message: "Each option id may appear only once", path: ["options"] },
    )
    .optional(),
});
export type ActivityWordingBody = z.infer<typeof activityWordingBodySchema>;

export interface ActivityOptionDto {
  id: string;
  label: string;
}

/** An activity with what a live screen needs to draw it. */
export interface LiveActivity {
  id: string;
  type: ActivitySlideKind;
  prompt: string;
  options: ActivityOptionDto[];
  /** Poll only. Off: the first answer counts until the host reopens the poll. */
  allowAnswerChange: boolean;
  /** Word cloud only: words each student may send (1 to 3). A poll always holds 1. */
  maxEntries: number;
  /** Shown with the question until the activity starts. */
  imageRef: string | null;
  /** On: the picture stays next to the answers after the start. */
  imageWithResults: boolean;
}

/** The counts of one poll run. `answered`: how many people have an answer. */
export interface PollTally {
  votes: Record<string, number>;
  answered: number;
}

// ---- Live session view ------------------------------------------------------

// PATCH /sessions/{sessionId}: move the room to another slide of the deck.
export const currentSlideBodySchema = z.object({ currentSlideId: z.uuid() });
export type CurrentSlideBody = z.infer<typeof currentSlideBodySchema>;

/** One slide as the presenter and the audience screen draw it. */
export interface LiveSlide extends Pick<SlideDto, "id" | "position" | "kind" | "elements"> {
  activity: LiveActivity | null;
}

/** State of one activity in this session. An activity with no run yet is in draft. */
export interface ActivityRunDto {
  activityId: string;
  activityRunId: string;
  state: ActivityRunState;
  /** Countdown end, ms since epoch (server clock), or null without a timer. */
  endsAt: number | null;
  /** The host reopened it at least once: students can add or change answers (MD-5 Q15). */
  reopened: boolean;
}

/**
 * An activity as a student phone gets it when the room reaches its slide. `results` (poll) and
 * `cloud` (word cloud) stay null until the host shows results: the phone never draws a chart or a
 * cloud during voting (MD-5 §7.1).
 */
export interface SlideActivityView {
  activity: LiveActivity;
  /** null: no run yet, so the activity is in draft. */
  run: ActivityRunDto | null;
  results: PollTally | null;
  cloud: WordCloudTally | null;
}

/** GET /sessions/{sessionId}/live: everything the presenter and the audience screen start from. */
export interface LiveSessionView {
  id: string;
  /** For wording edits, which go to the deck (PATCH /decks/{deckId}/slides/{slideId}/activity). */
  deckId: string;
  /** null once the session has ended: the PIN goes back to the pool. */
  pin: string | null;
  status: SessionStatus;
  title: string;
  /** null once the session has ended, like `pin`. */
  joinUrl: string | null;
  startedAt: string;
  /** Server clock in ms when the response was built, to correct the browser clock. */
  serverNow: number;
  currentSlideId: string | null;
  slides: LiveSlide[];
  runs: ActivityRunDto[];
  /** Counts of each poll run that has started, by run id. */
  tallies: Record<string, PollTally>;
  /** The cloud of each word cloud run that has started, by run id. Hidden words are left out. */
  clouds: Record<string, WordCloudTally>;
  /** Words the host hid, by run id. Only the host's screens get this response. */
  hiddenWords: Record<string, WordCount[]>;
  /** Session setting: the audience screen draws the chart while voting is open (MD-5 §7.1). */
  showResultsLive: boolean;
  /** Students can send live reactions. The host turns it on or off during the session. */
  reactionsEnabled: boolean;
  /** Students can ask and vote. The host opens or closes Q&A during the session. */
  qaOpen: boolean;
  /**
   * Every question of the session, hidden ones included, so the host can show one again. The
   * projector draws only the pinned (`highlighted`) one. Anonymous questions carry no author.
   */
  questions: LiveQuestion[];
  participantCount: number;
}
