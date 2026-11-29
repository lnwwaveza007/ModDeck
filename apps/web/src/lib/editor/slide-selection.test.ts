import type { SlideDto } from "@moddeck/shared";
import {
  cloneElementsWithFreshIds,
  moveSelectedSlides,
  reorderDraggedSlides,
  selectSlideRange,
  snapshotOf,
  toggleSlideSelection,
  wordingFromSnapshot,
} from "./slide-selection";

const IDS = ["s1", "s2", "s3", "s4", "s5"];

describe("slide-selection helpers", () => {
  it("selects a range between anchor and target in either direction", () => {
    expect(selectSlideRange(IDS, "s2", "s4")).toEqual(["s2", "s3", "s4"]);
    expect(selectSlideRange(IDS, "s4", "s2")).toEqual(["s2", "s3", "s4"]);
    expect(selectSlideRange(IDS, null, "s3")).toEqual(["s3"]);
  });

  it("toggles slides while preserving deck order and keeping at least one selected", () => {
    expect(toggleSlideSelection(IDS, ["s1"], "s3")).toEqual({
      ids: ["s1", "s3"],
      activeId: "s3",
    });
    expect(toggleSlideSelection(IDS, ["s1", "s3"], "s1")).toEqual({
      ids: ["s3"],
      activeId: "s3",
    });
    // Cannot deselect the very last selected slide.
    expect(toggleSlideSelection(IDS, ["s3"], "s3")).toEqual({
      ids: ["s3"],
      activeId: "s3",
    });
  });

  it("moves single, contiguous, and non-contiguous selections up and down", () => {
    expect(moveSelectedSlides(IDS, ["s1"], -1)).toBeNull();
    expect(moveSelectedSlides(IDS, ["s5"], 1)).toBeNull();
    expect(moveSelectedSlides(IDS, ["s2", "s3"], -1)).toEqual(["s2", "s3", "s1", "s4", "s5"]);
    expect(moveSelectedSlides(IDS, ["s2", "s3"], 1)).toEqual(["s1", "s4", "s2", "s3", "s5"]);
    expect(moveSelectedSlides(IDS, ["s2", "s4"], -1)).toEqual(["s2", "s1", "s4", "s3", "s5"]);
    expect(moveSelectedSlides(IDS, ["s1", "s3"], -1)).toBeNull();
  });

  it("reorders a multi-selected block together when one of its slides is dragged", () => {
    expect(reorderDraggedSlides(IDS, ["s2", "s3"], "s2", "s5")).toEqual([
      "s1",
      "s4",
      "s5",
      "s2",
      "s3",
    ]);
    expect(reorderDraggedSlides(IDS, ["s3", "s4"], "s4", "s1")).toEqual([
      "s3",
      "s4",
      "s1",
      "s2",
      "s5",
    ]);
    // Dragging an unselected slide only moves that slide.
    expect(reorderDraggedSlides(IDS, ["s1", "s2"], "s5", "s2")).toEqual([
      "s1",
      "s5",
      "s2",
      "s3",
      "s4",
    ]);
  });

  it("clones elements with fresh unique UUIDs", () => {
    const original = [
      {
        id: "0192f3a4-0000-7000-8000-0000000000a1",
        type: "text" as const,
        x: 10,
        y: 10,
        w: 40,
        text: "Hello",
        size: 3,
        bold: false,
        align: "left" as const,
      },
    ];
    const cloned = cloneElementsWithFreshIds(original);
    expect(cloned).toHaveLength(1);
    expect(cloned[0].id).not.toBe(original[0].id);
    expect(cloned[0]).toMatchObject({ type: "text", text: "Hello", x: 10, y: 10 });
  });

  it("builds valid activity wording only when complete", () => {
    const pollSlide: SlideDto = {
      id: "p1",
      position: 0,
      kind: "poll",
      elements: [],
      activity: {
        id: "a1",
        type: "poll",
        prompt: "Favorite?",
        options: [
          { id: "o1", label: "A" },
          { id: "o2", label: "B" },
        ],
        maxEntries: 1,
        imageRef: null,
        imageWithResults: false,
      },
      updatedAt: "2026-10-31T03:00:00.000Z",
    };
    expect(wordingFromSnapshot(snapshotOf(pollSlide))).toEqual({
      prompt: "Favorite?",
      options: [{ label: "A" }, { label: "B" }],
      imageRef: null,
      imageWithResults: false,
    });

    const incompletePoll: SlideDto = {
      ...pollSlide,
      activity: { ...pollSlide.activity!, options: [{ id: "o1", label: "Only one" }] },
    };
    expect(wordingFromSnapshot(snapshotOf(incompletePoll))).toBeNull();

    const cloudSlide: SlideDto = {
      id: "c1",
      position: 1,
      kind: "word_cloud",
      elements: [],
      activity: {
        id: "a2",
        type: "word_cloud",
        prompt: "One word?",
        options: [],
        maxEntries: 2,
        imageRef: null,
        imageWithResults: true,
      },
      updatedAt: "2026-10-31T03:00:00.000Z",
    };
    expect(wordingFromSnapshot(snapshotOf(cloudSlide))).toEqual({
      prompt: "One word?",
      maxEntries: 2,
      imageRef: null,
      imageWithResults: true,
    });
  });
});
