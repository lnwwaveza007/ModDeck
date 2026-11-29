"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { ApiError } from "@/lib/api/client";
import { BASE_PATH } from "@/lib/base-path";
import { cn } from "@/lib/cn";
import { formatDuration, useServerNow } from "@/lib/live/clock";
import { runLiveCommand } from "@/lib/live/commands";
import { useScreenLayers } from "@/lib/live/screen-channel";
import { useShortcuts } from "@/lib/live/shortcuts";
import { pinnedQuestion } from "@/lib/live/questions";
import { runOf, useLiveSession } from "@/lib/live/use-live-session";
import { useParticipants } from "@/lib/live/use-participants";
import { useSessionControl } from "@/lib/live/use-session-control";
import type { ControlUpdate, SessionControlView } from "@moddeck/shared";
import { Button, buttonClass } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { Toggle } from "@/components/ui/Toggle";
import { ActivityControls } from "./ActivityControls";
import { CohostDialog } from "./CohostDialog";
import { EndSessionButton, useSessionEnd } from "./EndSession";
import { Kbd } from "./Kbd";
import { LiveStage } from "./LiveStage";
import { ModerationView } from "./ModerationView";
import { PeopleDrawer } from "./PeopleDrawer";
import { PinnedQuestion } from "./PinnedQuestion";
import { QaPanel } from "./QaPanel";
import { ReactionLayer } from "./ReactionLayer";
import { ShortcutHelp } from "./ShortcutHelp";
import { SlideStrip } from "./SlideStrip";
import { WordingDialog } from "./WordingDialog";

const NO_VOTES = { votes: {}, answered: 0 };
const NO_WORDS = { words: [], entries: 0 };

const ERROR_KEYS = [
  "SESSION_ENDED",
  "INVALID_TRANSITION",
  "ACTIVITY_LOCKED",
  "NOT_CONTROLLER",
  "NETWORK_ERROR",
] as const;
type ErrorKey = (typeof ERROR_KEYS)[number] | "generic";

/** Widest 16:9 stage that fits the box on both axes, so the host screen never needs scrolling. */
const FIT_STAGE = "lg:w-[min(100cqw,calc(100cqh*16/9))]";

/** Gives a stage the leftover height on large screens (`cqh`), and the full width below that. */
function StageBox({ children }: { children: (fit: string) => React.ReactNode }) {
  return <div className="lg:min-h-0 lg:flex-1 lg:[container-type:size]">{children(FIT_STAGE)}</div>;
}

function errorKey(error: unknown): ErrorKey {
  const code = error instanceof ApiError ? error.code : "";
  return (ERROR_KEYS as readonly string[]).includes(code) ? (code as ErrorKey) : "generic";
}

/**
 * MD-15 H05 presenter control: the host runs the lecture from this one screen (MD-5 rule 2).
 * Current and next slide, the slide strip, activity controls, Q&A moderation, the participant
 * count and the clock. The audience screen (/screen/:id) follows the room, in another window on
 * the projector, or full screen on the only display with the O overlay.
 *
 * With a co-host (F12) only the one in control gets this screen. The other one, and the co-host
 * page (`mode="moderation"`), get the Q&A and people view with a take-over or take-back button.
 */
export function PresenterControl({
  sessionId,
  mode = "presenter",
}: {
  sessionId: string;
  mode?: "presenter" | "moderation";
}) {
  const t = useTranslations("presenter");
  const toast = useToast();
  const onError = (error: unknown) => toast(t(`errors.${errorKey(error)}`), { tone: "error" });
  const [state, controls] = useLiveSession(sessionId, { onError });
  const end = useSessionEnd(sessionId);
  const layers = useScreenLayers(
    sessionId,
    state.slides[state.currentIndex]?.id ?? null,
    state.currentIndex === 0,
    state.view?.showResultsLive,
  );
  const [help, setHelp] = useState(false);
  const [editing, setEditing] = useState(false);
  const [people, setPeople] = useState(false);
  const [participantList, participantControls] = useParticipants(
    sessionId,
    controls.subscribePeople,
    state.connection,
  );
  const [cohostOpen, setCohostOpen] = useState(false);
  const notify = (update: ControlUpdate, next: SessionControlView) => {
    const me = next.viewerId;
    const cohostName = next.cohost?.displayName ?? "";
    if (update.change === "takeover" && next.controllerId !== me) {
      toast(t("cohost.notice.takeover", { name: cohostName }), { duration: 8000 });
    } else if (update.change === "takeback" && next.role === "cohost") {
      toast(t("cohost.notice.takeback", { name: next.owner.displayName }), { duration: 8000 });
    } else if (update.change === "accepted" && next.role === "owner") {
      toast(t("cohost.notice.accepted", { name: cohostName }), { tone: "success" });
    }
  };
  const [control, controlActions] = useSessionControl(
    sessionId,
    controls.subscribeControl,
    state.connection,
    notify,
  );
  const moderating = mode === "moderation" || !control.inControl;
  const durationRef = useRef<number | undefined | null>(undefined);
  const now = useServerNow(state.clockOffset);

  useShortcuts((command) => {
    if (moderating) return false;
    if (command === "help") return setHelp((open) => !open);
    const duration = durationRef.current;
    if (command === "toggleActivity" && duration === null) return; // invalid custom timer
    return runLiveCommand(command, state, controls, layers, duration ?? undefined);
  });

  const { view, slides, currentIndex, runs, tallies, clouds, hiddenWords } = state;
  if (state.loadError || !view || !control.settled) {
    return (
      <main className="grid min-h-[70vh] place-items-center">
        <p role="status">{state.loadError ? t(`loadError.${state.loadError}`) : t("loading")}</p>
      </main>
    );
  }
  const access = control.view;
  // The owner removed this co-host: their socket closes and the page has nothing left to show.
  if (access?.role === "cohost" && access.cohost?.userId !== access.viewerId) {
    return (
      <main className="grid min-h-[70vh] place-items-center">
        <p role="status">{t("cohost.removedYou")}</p>
      </main>
    );
  }
  if (access && moderating) {
    return (
      <ModerationView
        sessionId={sessionId}
        state={state}
        controls={controls}
        people={participantList}
        peopleControls={participantControls}
        control={access}
        inControl={control.inControl}
        actions={controlActions}
        onError={onError}
      />
    );
  }
  const isOwner = access?.role !== "cohost";

  const current = slides[currentIndex];
  const next = slides[currentIndex + 1];
  const activity = current?.activity ?? null;
  const run = activity ? runOf(runs, activity.id) : null;
  const tally = run ? (tallies[run.activityRunId] ?? NO_VOTES) : undefined;
  const cloud = run ? (clouds[run.activityRunId] ?? NO_WORDS) : undefined;
  const pin = view.pin?.replace(/(\d{3})(\d{3})/, "$1 $2");
  const elapsed = Math.max(0, (now - Date.parse(view.startedAt)) / 1000);
  const participants =
    participantList.rows?.length ?? end.session?.participantCount ?? view.participantCount;
  const [screen, setScreen] = layers;
  const pinned = pinnedQuestion(state.questions);

  return (
    <div className="flex min-h-screen flex-col bg-neutral-100 text-foreground lg:h-dvh lg:min-h-[42rem]">
      <header className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-neutral-200 bg-background px-6 py-2">
        <span className="rounded-full bg-error-600 px-3 py-0.5 text-sm font-bold text-white">
          {t("live")}
        </span>
        <h1 className="min-w-0 flex-1 truncate text-lg font-bold">{view.title}</h1>
        {/* An ended session has given its PIN back. */}
        {pin && (
          <span className="rounded-md bg-neutral-100 px-2.5 py-1 font-mono text-sm font-semibold text-primary-700">
            PIN {pin}
          </span>
        )}
        <span className="rounded-md bg-neutral-100 px-2.5 py-1 text-sm font-semibold tabular-nums">
          <span className="sr-only">{t("elapsed")} </span>
          {formatDuration(elapsed)}
        </span>
        <Button variant="secondary" aria-haspopup="dialog" onClick={() => setPeople(true)}>
          {participantList.rows
            ? t("people.button", { online: participantList.online, total: participants })
            : t("participants", { count: participants })}
        </Button>
        <span
          role="status"
          className={cn(
            "text-sm",
            state.connection === "online" ? "text-success-700" : "font-semibold text-warning-800",
          )}
        >
          {t(`connection.${state.connection}`)}
        </span>
        {isOwner && access && (
          <Button variant="secondary" aria-haspopup="dialog" onClick={() => setCohostOpen(true)}>
            {access.cohost
              ? t("cohost.buttonWith", { name: access.cohost.displayName })
              : t("cohost.button")}
          </Button>
        )}
        <a
          href={`${BASE_PATH}/screen/${sessionId}`}
          target={`moddeck-screen-${sessionId}`}
          className={buttonClass({ variant: "secondary" })}
        >
          {t("openScreen")}
        </a>
        <Button variant="ghost" onClick={() => setHelp(true)} aria-label={t("shortcuts.title")}>
          ? <Kbd>?</Kbd>
        </Button>
        {/* Only the owner ends the session, also while the co-host has control. */}
        {isOwner && (
          <EndSessionButton ending={end.ending} onEnd={() => void end.end().catch(onError)} />
        )}
      </header>

      <div className="mx-auto flex min-h-0 w-full max-w-7xl flex-1 flex-col gap-4 p-4 lg:px-6">
        {state.ended && (
          <p role="status" className="rounded-xl bg-neutral-200 px-5 py-3 font-semibold">
            {t("ended")}
          </p>
        )}
        {!state.ended && access?.role === "cohost" && (
          <p role="status" className="rounded-xl bg-warning-50 px-5 py-3 text-sm text-warning-800">
            {t("cohost.youTookOver", { name: access.owner.displayName })}
          </p>
        )}

        <div className="grid gap-4 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_320px] lg:grid-rows-[minmax(0,1fr)]">
          <main className="flex min-w-0 flex-col gap-4 lg:min-h-0">
            <div className="grid gap-4 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] lg:min-h-0 lg:flex-1 lg:grid-rows-[minmax(0,1fr)]">
              <section aria-label={t("current")} className="flex min-w-0 flex-col gap-2 lg:min-h-0">
                <p className="text-sm">
                  <b>{t("nowShowing", { index: currentIndex + 1, total: slides.length })}</b>
                  {screen.blank && <span className="ml-2 text-warning-800">· {t("blanked")}</span>}
                  {screen.join && <span className="ml-2 text-warning-800">· {t("joinShown")}</span>}
                </p>
                {current && (
                  <StageBox>
                    {(fit) => (
                      <div className={cn("@container relative w-full", fit)}>
                        <LiveStage
                          slide={current}
                          run={run ?? undefined}
                          tally={tally}
                          cloud={cloud}
                          liveChart={screen.liveChart}
                          now={now}
                          className="shadow-sm"
                        />
                        {pinned && !screen.join && (
                          <PinnedQuestion question={pinned} className="rounded-lg" />
                        )}
                        {state.reactionsEnabled && (
                          <ReactionLayer
                            subscribe={controls.subscribeReactions}
                            className="rounded-lg"
                          />
                        )}
                      </div>
                    )}
                  </StageBox>
                )}
              </section>
              <section aria-label={t("next")} className="flex min-w-0 flex-col gap-2 lg:min-h-0">
                <p className="text-sm">
                  <b>{t("next")}</b>
                  {next && ` · ${t("slide", { index: currentIndex + 2 })}`}
                </p>
                {next ? (
                  <StageBox>
                    {(fit) => (
                      <LiveStage
                        slide={next}
                        now={now}
                        thumbnail
                        className={cn("opacity-90", fit)}
                      />
                    )}
                  </StageBox>
                ) : (
                  <div className="grid aspect-video place-items-center rounded-lg border border-dashed border-neutral-300 text-sm text-muted">
                    {t("lastSlide")}
                  </div>
                )}
                <div className="flex gap-2">
                  <Button
                    variant="secondary"
                    size="lg"
                    aria-label={t("previous")}
                    disabled={currentIndex === 0}
                    onClick={controls.previous}
                  >
                    ← <Kbd>←</Kbd>
                  </Button>
                  <Button
                    variant="secondary"
                    size="lg"
                    className="flex-1"
                    disabled={!next && !screen.join}
                    onClick={() => runLiveCommand("next", state, controls, layers)}
                  >
                    {screen.join ? t("showSlide") : t("nextButton")} → <Kbd>Space</Kbd>
                  </Button>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="ghost"
                    aria-pressed={screen.blank}
                    onClick={() => setScreen({ blank: !screen.blank })}
                  >
                    {t("blank")} <Kbd>B</Kbd>
                  </Button>
                  <Button
                    variant="ghost"
                    aria-pressed={screen.join}
                    onClick={() => setScreen({ join: !screen.join })}
                  >
                    {t("joinScreen")} <Kbd>J</Kbd>
                  </Button>
                  <Button
                    variant="ghost"
                    aria-pressed={screen.joinBar}
                    onClick={() => setScreen({ joinBar: !screen.joinBar })}
                  >
                    {t("joinBar")} <Kbd>H</Kbd>
                  </Button>
                </div>
              </section>
            </div>

            {activity && run ? (
              <ActivityControls
                key={activity.id}
                activity={activity}
                run={run}
                tally={tally ?? NO_VOTES}
                cloud={cloud ?? NO_WORDS}
                hiddenWords={run ? (hiddenWords[run.activityRunId] ?? []) : []}
                onSetWordHidden={(key, hidden) => controls.setWordHidden(activity.id, key, hidden)}
                liveChart={screen.liveChart}
                onLiveChart={() => setScreen({ liveChart: !screen.liveChart })}
                now={now}
                durationRef={durationRef}
                onAct={(action, duration) => controls.act(activity.id, action, duration)}
                onEditWording={isOwner ? () => setEditing(true) : undefined}
              />
            ) : (
              <p className="rounded-xl border border-dashed border-neutral-300 bg-background px-5 py-4 text-sm text-muted">
                {t("noActivity")}
              </p>
            )}
          </main>

          <aside className="flex flex-col gap-4 lg:min-h-0 lg:overflow-y-auto">
            <QaPanel
              questions={state.questions}
              open={state.qaOpen}
              ended={state.ended}
              onSetOpen={(open) => void controls.setQa(open)}
              onModerate={controls.moderate}
            />
            <section
              aria-label={t("reactions.title")}
              className="flex flex-col gap-1 rounded-xl border border-neutral-200 bg-background p-5"
            >
              <h2 className="font-bold">{t("reactions.title")}</h2>
              <Toggle
                label={t("reactions.toggle")}
                description={t("reactions.description")}
                checked={state.reactionsEnabled}
                disabled={state.ended}
                onCheckedChange={(enabled) => void controls.setReactions(enabled)}
              />
            </section>
            <section className="flex flex-col gap-1 rounded-xl border border-neutral-200 bg-background p-5 text-sm">
              <h2 className="font-bold">{t("singleDisplay.title")}</h2>
              <p className="text-muted">{t("singleDisplay.body")}</p>
            </section>
          </aside>
        </div>

        <SlideStrip
          slides={slides}
          currentIndex={currentIndex}
          runs={runs}
          now={now}
          onSelect={controls.goTo}
        />
      </div>

      {help && <ShortcutHelp onClose={() => setHelp(false)} />}
      {people && (
        <PeopleDrawer
          state={participantList}
          controls={participantControls}
          ended={state.ended}
          onClose={() => setPeople(false)}
        />
      )}
      {cohostOpen && access && (
        <CohostDialog
          control={access}
          actions={controlActions}
          ended={state.ended}
          onClose={() => setCohostOpen(false)}
        />
      )}
      {editing && activity && current && (
        <WordingDialog
          activity={activity}
          onSave={(body) => controls.editWording(current.id, body)}
          onClose={() => setEditing(false)}
        />
      )}
    </div>
  );
}
