"use client";

import Image from "next/image";
import { useTranslations } from "next-intl";
import type {
  ActivityRunDto,
  LiveActivity,
  LiveSlide,
  PollTally,
  WordCloudTally,
} from "@moddeck/shared";
import { RichText } from "@/components/content/RichText";
import { SlideRenderer } from "@/components/content/SlideRenderer";
import { COMPACT_OPTIONS, DENSE_OPTIONS, OptionKey, PollChart } from "@/components/poll/PollChart";
import { WordCloud } from "@/components/wordcloud/WordCloud";
import { slideImageUrl } from "@/lib/api/slides";
import { cn } from "@/lib/cn";
import { formatDuration, secondsLeft } from "@/lib/live/clock";

/**
 * One live slide on a 16:9 stage (MD-15 P02–P05): a content slide through SlideRenderer, an
 * activity with its question, options and state. The audience screen draws it full size, the
 * presenter as its "now showing" preview. Sizes are `cqw`, so both are the same picture.
 */
export function LiveStage({
  slide,
  run,
  tally,
  cloud,
  liveChart = false,
  now,
  className,
  thumbnail = false,
}: {
  slide: LiveSlide;
  run?: ActivityRunDto;
  /** The counts of this run. Without them (a thumbnail) the stage draws no chart. */
  tally?: PollTally;
  /** The words of this run, with the same rule: without them the stage draws no cloud. */
  cloud?: WordCloudTally;
  /** Draw the chart or the cloud while the activity is open ("show results live", MD-5 §7.1). */
  liveChart?: boolean;
  now: number;
  className?: string;
  thumbnail?: boolean;
}) {
  if (slide.kind === "content" || !slide.activity) {
    return (
      <SlideRenderer
        slide={{ kind: "content", elements: slide.elements }}
        mode={thumbnail ? "thumbnail" : "stage"}
        className={className}
      />
    );
  }
  return (
    <div
      aria-hidden={thumbnail ? true : undefined}
      className={cn(
        "@container relative aspect-video w-full overflow-hidden rounded-lg border border-neutral-200 bg-background text-foreground",
        thumbnail && "pointer-events-none select-none",
        className,
      )}
    >
      <ActivityView
        slide={slide}
        run={run}
        tally={tally}
        cloud={cloud}
        liveChart={liveChart}
        now={now}
        thumbnail={thumbnail}
      />
    </div>
  );
}

function ActivityView({
  slide,
  run,
  tally,
  cloud,
  liveChart,
  now,
  thumbnail,
}: {
  slide: LiveSlide;
  run?: ActivityRunDto;
  tally?: PollTally;
  cloud?: WordCloudTally;
  liveChart: boolean;
  now: number;
  thumbnail: boolean;
}) {
  const t = useTranslations("presenter.stage");
  const activity = slide.activity!;
  const state = run?.state ?? "draft";
  const left = state === "live" && run?.endsAt ? secondsLeft(run.endsAt, now) : null;
  // The picture stays with the question until the activity starts. From then on the options,
  // the chart or the cloud take its place, unless the host keeps it with the results: then the
  // picture moves to the left and the answers go on its right.
  const image = activity.imageRef;
  const beside = image !== null && state !== "draft" && activity.imageWithResults;
  const scrollable = !thumbnail && activity.type === "poll";
  const answers =
    activity.type === "word_cloud" ? (
      cloud && (state === "results_shown" || (state === "live" && liveChart)) ? (
        cloud.words.length > 0 ? (
          <WordCloud words={cloud.words} scale="stage" className="min-h-0 flex-1" />
        ) : (
          <p className="m-auto text-center text-[2.4cqw] font-semibold text-neutral-700">
            {t("noWords")}
          </p>
        )
      ) : null
    ) : tally && (state === "results_shown" || (state === "live" && liveChart)) ? (
      <PollChart options={activity.options} tally={tally} scale="stage" narrow={beside} />
    ) : (
      <PollOptions options={activity.options} oneColumn={beside} />
    );

  return (
    <div className="absolute inset-0 flex flex-col gap-[2.2cqw] p-[5cqw]">
      <div className="flex items-center gap-[1.5cqw] text-[2cqw] font-semibold">
        <span className="rounded-full bg-primary-100 px-[1.6cqw] py-[0.5cqw] text-primary-800">
          {t(`kind.${activity.type}`)}
        </span>
        <span className="text-muted">{t(`state.${state}`)}</span>
        {left !== null && (
          <span
            className={cn(
              "ml-auto rounded-full px-[1.6cqw] py-[0.5cqw] font-mono tabular-nums",
              left <= 10 ? "bg-error-600 text-white" : "bg-neutral-900 text-white",
            )}
          >
            {formatDuration(left)}
          </span>
        )}
      </div>
      <RichText source={activity.prompt} className="text-[4cqw] leading-[1.3] font-semibold" />
      {image && state === "draft" ? (
        <StageImage imageRef={image} alt={t("imageAlt")} className="flex-1" />
      ) : beside ? (
        <div className="flex min-h-0 flex-1 gap-[3cqw]">
          <StageImage imageRef={image} alt={t("imageAlt")} className="w-[38%] shrink-0" />
          <div
            className={cn(
              "flex min-h-0 min-w-0 flex-1 flex-col",
              scrollable ? "overflow-y-auto overscroll-contain pr-[0.4cqw]" : "justify-center",
            )}
          >
            {answers}
          </div>
        </div>
      ) : scrollable ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain pr-[0.4cqw]">
          {answers}
        </div>
      ) : (
        answers
      )}
      {activity.type === "poll" && tally && (state === "live" || state === "closed") && (
        <p className="mt-auto text-center text-[2cqw] font-semibold text-neutral-700 tabular-nums">
          {state === "closed" && `${t("votingClosed")} · `}
          {t("answered", { count: tally.answered })}
        </p>
      )}
      {activity.type === "word_cloud" && cloud && (state === "live" || state === "closed") && (
        <p className="mt-auto text-center text-[2cqw] font-semibold text-neutral-700 tabular-nums">
          {state === "closed" && `${t("sendingClosed")} · `}
          {t("wordsSent", { count: cloud.entries })}
        </p>
      )}
    </div>
  );
}

function StageImage({
  imageRef,
  alt,
  className,
}: {
  imageRef: string;
  alt: string;
  className: string;
}) {
  return (
    <div className={cn("relative min-h-0", className)}>
      <Image
        src={slideImageUrl(imageRef)}
        alt={alt}
        fill
        unoptimized
        sizes="100vw"
        className="object-contain"
        draggable={false}
      />
    </div>
  );
}

function PollOptions({
  options,
  oneColumn = false,
}: {
  options: LiveActivity["options"];
  /** Next to the picture there is room for fewer columns. */
  oneColumn?: boolean;
}) {
  const compact = options.length > COMPACT_OPTIONS;
  const dense = !compact && options.length > DENSE_OPTIONS;
  return (
    <ol
      className={cn(
        "grid",
        compact
          ? oneColumn
            ? "grid-cols-2 gap-[0.6cqw]"
            : "grid-cols-3 gap-[0.7cqw]"
          : cn(oneColumn ? "grid-cols-1" : "grid-cols-2", dense ? "gap-[0.8cqw]" : "gap-[1.2cqw]"),
      )}
    >
      {options.map((option, index) => (
        <li
          key={option.id}
          className={cn(
            "flex min-w-0 items-center border-[0.15cqw] border-neutral-200",
            compact
              ? "gap-[0.9cqw] rounded-[0.9cqw] px-[1.1cqw] py-[0.45cqw] text-[1.6cqw] leading-[1.25]"
              : dense
                ? "gap-[1.6cqw] rounded-[1.2cqw] px-[1.8cqw] py-[0.5cqw] text-[2.1cqw]"
                : "gap-[1.6cqw] rounded-[1.2cqw] px-[1.8cqw] py-[1cqw] text-[2.6cqw]",
          )}
        >
          <OptionKey index={index} dense={dense} compact={compact} />
          <RichText source={option.label} className="min-w-0 flex-1" />
        </li>
      ))}
    </ol>
  );
}
