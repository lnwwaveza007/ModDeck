"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  DECK_SLIDES_MAX,
  SLIDE_ELEMENTS_MAX,
  SLIDE_IMAGE_MAX_BYTES,
  type ImportDto,
  type SlideDto,
  type SlideElement,
  type SlideKind,
} from "@moddeck/shared";
import { LiveStage } from "@/components/presenter/LiveStage";
import { SessionHeader } from "@/components/shell/SessionHeader";
import { EmptyState } from "@/components/states/EmptyState";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingState } from "@/components/states/LoadingState";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { ApiError } from "@/lib/api/client";
import {
  createSlide,
  deleteSlide,
  duplicateSlide,
  getDeck,
  reorderSlides,
  saveElements,
  uploadSlideImage,
} from "@/lib/api/slides";
import { editActivityWording } from "@/lib/api/live";
import { startSession } from "@/lib/api/sessions";
import {
  alignBox,
  copyElements,
  createElement,
  elementBox,
  moveLayers,
  placeElements,
  unionBox,
  updateElement,
  type AlignEdge,
  type LayerMove,
} from "@/lib/editor/elements";
import { History } from "@/lib/editor/history";
import { IMPORT_MAX_MB, resolveImportErrorKey, validatePdfFile } from "@/lib/editor/import-error";
import { mergeImported } from "@/lib/editor/import-merge";
import { usePdfImport } from "@/lib/editor/use-pdf-import";
import { readImageAspect } from "@/lib/editor/image";
import {
  isPollComplete,
  pollBody,
  pollDraftOf,
  withSavedIds,
  type PollDraft,
} from "@/lib/editor/poll-draft";
import { SaveQueue } from "@/lib/editor/save-queue";
import {
  cloneElementsWithFreshIds,
  moveSelectedSlides,
  readSlideClipboard,
  selectSlideRange,
  snapshotOf,
  toggleSlideSelection,
  wordingFromSnapshot,
  writeSlideClipboard,
  type SlideSnapshot,
} from "@/lib/editor/slide-selection";
import {
  isWordCloudComplete,
  wordCloudBody,
  wordCloudDraftOf,
  type WordCloudDraft,
} from "@/lib/editor/word-cloud-draft";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  DuplicateIcon,
  IconButton,
  RedoIcon,
  TrashIcon,
  UndoIcon,
} from "./ActionIcons";
import { AddSlideDialog } from "./AddSlideDialog";
import { ElementPanel } from "./ElementPanel";
import { ImportProgress } from "./ImportProgress";
import { InsertBar, type InsertKind } from "./InsertBar";
import { PollEditor } from "./PollEditor";
import { SaveIndicator } from "./SaveIndicator";
import { SlideCanvas, type SlideCanvasHandle } from "./SlideCanvas";
import { SlideContextMenu } from "./SlideContextMenu";
import { SlideList, type SlideSelectModifiers } from "./SlideList";
import { WordCloudEditor } from "./WordCloudEditor";

type Load =
  { status: "loading" } | { status: "error" } | { status: "notFound" } | { status: "ready" };

/**
 * MD-15 H02 deck editor (F8). Slide list on the left, the slide on a canvas in the middle, the
 * selected element's settings on the right. A slide is a canvas: add a heading, text, code, a
 * formula or an image, then drag it anywhere. Every change autosaves (technical design §3.3).
 */
export function DeckEditor({ deckId }: { deckId: string }) {
  const t = useTranslations("editor");
  const tPages = useTranslations("pages");
  const tStates = useTranslations("states");
  const tCommon = useTranslations("common");
  const router = useRouter();
  const toast = useToast();

  const [queue] = useState(() => new SaveQueue());
  const canvas = useRef<SlideCanvasHandle>(null);
  const navRef = useRef<HTMLElement>(null);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [title, setTitle] = useState("");
  const [slides, setSlides] = useState<SlideDto[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedSlideIds, setSelectedSlideIds] = useState<string[]>([]);
  const selectionAnchor = useRef<string | null>(null);
  const [copiedSlides, setCopiedSlides] = useState<SlideSnapshot[]>(() => readSlideClipboard());
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    targetId: string | null;
  } | null>(null);
  // Polls as the host writes them, by slide id. They reach the server once complete.
  const [pollDrafts] = useState(() => new Map<string, PollDraft>());
  // Word clouds the same way: the prompt and the limit per student, by slide id.
  const [cloudDrafts] = useState(() => new Map<string, WordCloudDraft>());
  // The elements selected on the current slide (one or a group), and the one being typed into.
  const [elementIds, setElementIds] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  // What the host did, for undo and redo. A slide that an undo brings back has a new id on the
  // server, so history keeps the id the slide first had, and these maps go between the two.
  const [history] = useState(() => new History());
  const rootOf = useRef(new Map<string, string>());
  const currentOf = useRef(new Map<string, string>());
  const applying = useRef(false);
  const undoable = useSyncExternalStore(
    history.subscribe,
    () => history.snapshot,
    () => "00",
  );
  // Bumped by "Try again" to load the deck once more.
  const [attempt, setAttempt] = useState(0);

  // The newest slides, for work that finishes after a render (an upload).
  const latest = useRef(slides);
  useEffect(() => {
    latest.current = slides;
  });

  // PDF import (F9): the pages come in while the host keeps editing. A finished page replaces the
  // empty slide that waited for it; nothing else in the editor changes.
  const tImport = useTranslations("editor.import");
  const refreshImported = useCallback(() => {
    getDeck(deckId).then(
      (deck) => {
        latest.current = mergeImported(latest.current, deck.slides);
        setSlides(latest.current);
      },
      () => undefined,
    );
  }, [deckId]);
  const pdf = usePdfImport({
    deckId,
    onSlidesChanged: refreshImported,
    onFinished: (job: ImportDto) => {
      if (job.failedPages === 0) {
        toast(tImport("done", { count: job.donePages }), { tone: "success" });
      }
    },
  });

  const selectedIndex = slides.findIndex((slide) => slide.id === selectedId);
  const selected = selectedIndex === -1 ? undefined : slides[selectedIndex];
  const validSelectedIds = useMemo(() => {
    const valid = slides
      .filter((slide) => selectedSlideIds.includes(slide.id))
      .map((slide) => slide.id);
    if (valid.length > 0) return valid;
    return selectedId && slides.some((slide) => slide.id === selectedId) ? [selectedId] : [];
  }, [slides, selectedSlideIds, selectedId]);
  const elements = selected?.elements;
  // Only one selected element has its own settings; a group has the group tools.
  const picked = elements?.filter((el) => elementIds.includes(el.id)) ?? [];
  const element = picked.length === 1 ? picked[0] : null;

  const apply = useCallback(
    (deck: { title: string; slides: SlideDto[] }) => {
      setTitle(deck.title);
      setSlides(deck.slides);
      setSelectedId((current) => {
        const next = deck.slides.some((slide) => slide.id === current)
          ? current
          : (deck.slides[0]?.id ?? null);
        setSelectedSlideIds(next ? [next] : []);
        selectionAnchor.current = next;
        return next;
      });
      setElementIds([]);
      setEditingId(null);
      setContextMenu(null);
      // What the server has replaces what the host did, so older steps no longer fit.
      pollDrafts.clear();
      cloudDrafts.clear();
      history.clear();
      rootOf.current.clear();
      currentOf.current.clear();
      setLoad({ status: "ready" });
    },
    [history, pollDrafts, cloudDrafts],
  );

  const handleLoadError = useCallback(
    (error: unknown) => {
      if (error instanceof ApiError && error.status === 401) router.replace("/login");
      else if (error instanceof ApiError && error.status === 404) setLoad({ status: "notFound" });
      else setLoad({ status: "error" });
    },
    [router],
  );

  useEffect(() => {
    let active = true;
    getDeck(deckId).then(
      (deck) => active && apply(deck),
      (error) => active && handleLoadError(error),
    );
    return () => {
      active = false;
    };
  }, [deckId, attempt, apply, handleLoadError]);

  // Edits still waiting go out when the host leaves or hides the tab.
  useEffect(() => {
    const flush = () => void queue.flush();
    const onVisibility = () => document.visibilityState === "hidden" && flush();
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (queue.status !== "saved") event.preventDefault();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("beforeunload", onBeforeUnload);
      queue.dispose();
    };
  }, [queue]);

  /** After a request the editor could not finish: say why, then show what the server has. */
  const recover = useCallback(
    (error: unknown) => {
      const locked = error instanceof ApiError && error.code === "ACTIVITY_LOCKED";
      // A slide whose activity ran in a past session keeps its results in Session history.
      const hasResults = locked && error.details?.reason === "HAS_RESULTS";
      toast(
        t(
          hasResults
            ? "errors.ACTIVITY_HAS_RESULTS"
            : locked
              ? "errors.ACTIVITY_LOCKED"
              : "errors.generic",
        ),
        { tone: "error" },
      );
      getDeck(deckId).then(apply, handleLoadError);
    },
    [apply, deckId, handleLoadError, t, toast],
  );

  function selectSlide(slideId: string, modifiers?: SlideSelectModifiers) {
    const orderedIds = latest.current.map((slide) => slide.id);
    if (modifiers?.shiftKey) {
      const range = selectSlideRange(orderedIds, selectionAnchor.current ?? selectedId, slideId);
      setSelectedSlideIds(range);
      setSelectedId(slideId);
    } else if (modifiers?.ctrlKey || modifiers?.metaKey) {
      const toggled = toggleSlideSelection(orderedIds, validSelectedIds, slideId);
      setSelectedSlideIds(toggled.ids);
      setSelectedId(toggled.activeId);
      selectionAnchor.current = slideId;
    } else {
      setSelectedId(slideId);
      setSelectedSlideIds([slideId]);
      selectionAnchor.current = slideId;
    }
    setElementIds([]);
    setEditingId(null);
    setContextMenu(null);
  }

  function selectSlideIds(ids: string[], activeId?: string) {
    const ordered = latest.current
      .filter((slide) => ids.includes(slide.id))
      .map((slide) => slide.id);
    if (ordered.length === 0) return;
    const primary = activeId && ordered.includes(activeId) ? activeId : ordered[0];
    setSelectedSlideIds(ordered);
    setSelectedId(primary);
    selectionAnchor.current = ordered[0];
    setElementIds([]);
    setEditingId(null);
    setContextMenu(null);
  }

  function openSlideContextMenu(event: ReactMouseEvent, targetId: string | null) {
    if (targetId !== null && !validSelectedIds.includes(targetId)) {
      setSelectedId(targetId);
      setSelectedSlideIds([targetId]);
      selectionAnchor.current = targetId;
      setElementIds([]);
      setEditingId(null);
    }
    setContextMenu({ x: event.clientX, y: event.clientY, targetId });
  }

  // The canvas changed: show it at once and save it after a short pause.
  function setElements(slideId: string, next: SlideElement[]) {
    const before = latest.current.find((slide) => slide.id === slideId)?.elements;
    if (!before) return;
    latest.current = latest.current.map((slide) =>
      slide.id === slideId ? { ...slide, elements: next } : slide,
    );
    if (!applying.current) history.record(rootId(slideId), before, next);
    setSlides(latest.current);
    queue.patch(slideId, { elements: next }, (body) =>
      saveElements(deckId, slideId, body.elements),
    );
  }

  const showActivity = useCallback((slideId: string, activity: SlideDto["activity"]) => {
    latest.current = latest.current.map((slide) =>
      slide.id === slideId ? { ...slide, activity } : slide,
    );
    setSlides(latest.current);
  }, []);

  // A poll changed: show it on the stage at once, and save it after a pause if it is complete.
  // The request reads the newest draft when it goes out, with the ids of earlier saves.
  function changePoll(slideId: string, draft: PollDraft) {
    pollDrafts.set(slideId, draft);
    const current = latest.current.find((slide) => slide.id === slideId)?.activity;
    if (!current) return;
    showActivity(slideId, {
      ...current,
      prompt: draft.prompt,
      options: draft.rows.map((row) => ({ id: row.id ?? row.key, label: row.label })),
      imageRef: draft.imageRef,
      imageWithResults: draft.imageWithResults,
    });
    if (!isPollComplete(draft)) return;
    queue.patch(`activity:${slideId}`, {}, async () => {
      const newest = pollDrafts.get(slideId);
      if (!newest || !isPollComplete(newest)) return;
      const saved = await editActivityWording(deckId, slideId, pollBody(newest));
      const latestDraft = pollDrafts.get(slideId);
      if (latestDraft) {
        pollDrafts.set(slideId, withSavedIds(latestDraft, newest.rows, saved.options));
      }
    });
  }

  // A word cloud changed: show it on the stage at once, and save it after a pause if it is
  // complete (a prompt is written). The request reads the newest draft when it goes out.
  function changeWordCloud(slideId: string, draft: WordCloudDraft) {
    cloudDrafts.set(slideId, draft);
    const current = latest.current.find((slide) => slide.id === slideId)?.activity;
    if (!current) return;
    showActivity(slideId, {
      ...current,
      prompt: draft.prompt,
      maxEntries: draft.maxEntries,
      imageRef: draft.imageRef,
      imageWithResults: draft.imageWithResults,
    });
    if (!isWordCloudComplete(draft)) return;
    queue.patch(`activity:${slideId}`, {}, async () => {
      const newest = cloudDrafts.get(slideId);
      if (!newest || !isWordCloudComplete(newest)) return;
      await editActivityWording(deckId, slideId, wordCloudBody(newest));
    });
  }

  function insertElement(kind: InsertKind) {
    if (!selected || selected.elements.length >= SLIDE_ELEMENTS_MAX) return;
    const created = createElement(kind, { index: selected.elements.length });
    history.breakGroup();
    setElements(selected.id, [...selected.elements, created]);
    history.breakGroup();
    setElementIds([created.id]);
    // Type straight away, like adding a text box in a design tool.
    setEditingId(created.id);
  }

  async function insertImage(file: File) {
    if (!selected || selected.elements.length >= SLIDE_ELEMENTS_MAX) return;
    const slide = selected;
    try {
      const [{ imageRef }, imageAspect] = await Promise.all([
        queue.run(() => uploadSlideImage(deckId, file)),
        readImageAspect(file),
      ]);
      // The list may have changed while the file uploaded, so build on the newest one.
      const current = latest.current.find((s) => s.id === slide.id);
      if (!current) return;
      const created = createElement("image", {
        index: current.elements.length,
        imageRef,
        imageAspect,
      });
      history.breakGroup();
      setElements(slide.id, [...current.elements, created]);
      history.breakGroup();
      setElementIds([created.id]);
    } catch (error) {
      recover(error);
    }
  }

  function importPdf(file: File) {
    setAddOpen(false);
    const problem = validatePdfFile(file);
    if (problem) {
      return void toast(tImport(`errors.${problem}`, { size: IMPORT_MAX_MB }), { tone: "error" });
    }
    pdf.start(file).catch((error: unknown) => {
      if (error instanceof ApiError && error.status === 401) return router.replace("/login");
      toast(importError(error), { tone: "error" });
    });
  }

  // The reason the server gave, or the status when the answer was not in the usual shape.
  function importError(error: unknown): string {
    return tImport(`errors.${resolveImportErrorKey(error)}`, { size: IMPORT_MAX_MB });
  }

  function retryImportPages() {
    pdf.retry().catch((error: unknown) => toast(importError(error), { tone: "error" }));
  }

  function rejectImage(reason: "type" | "size") {
    toast(
      reason === "type"
        ? t("errors.imageType")
        : t("errors.imageSize", { size: SLIDE_IMAGE_MAX_BYTES / (1024 * 1024) }),
      { tone: "error" },
    );
  }

  function changeElement(change: Partial<SlideElement>) {
    if (!selected || !element) return;
    setElements(selected.id, updateElement(selected.elements, element.id, change));
  }

  // Moves the whole selection flush to an edge of the slide, as one box.
  function alignElement(edge: AlignEdge) {
    if (!selected || picked.length === 0) return;
    const bounds = unionBox(
      picked.map((el) => elementBox(el, canvas.current?.measureHeight(el.id) ?? 0)),
    );
    const to = alignBox(bounds, edge);
    history.breakGroup();
    setElements(
      selected.id,
      placeElements(
        selected.elements,
        new Map(picked.map((el) => [el.id, { x: el.x, y: el.y }])),
        to.x - bounds.x,
        to.y - bounds.y,
      ),
    );
    history.breakGroup();
  }

  function layerElement(move: LayerMove) {
    if (!selected || picked.length === 0) return;
    history.breakGroup();
    setElements(
      selected.id,
      moveLayers(
        selected.elements,
        picked.map((el) => el.id),
        move,
      ),
    );
    history.breakGroup();
  }

  function duplicateElements(ids = picked.map((el) => el.id)) {
    if (!selected || ids.length === 0) return;
    if (selected.elements.length + ids.length > SLIDE_ELEMENTS_MAX) return;
    const { elements: next, copyIds } = copyElements(selected.elements, ids);
    if (copyIds.length === 0) return;
    history.breakGroup();
    setElements(selected.id, next);
    history.breakGroup();
    setElementIds(copyIds);
  }

  function deleteElements(ids = picked.map((el) => el.id)) {
    if (!selected || ids.length === 0) return;
    history.breakGroup();
    setElements(
      selected.id,
      selected.elements.filter((el) => !ids.includes(el.id)),
    );
    history.breakGroup();
    setElementIds([]);
    setEditingId(null);
  }

  /** The picture of a poll or word cloud. The editor saves it with the wording. */
  async function uploadActivityImage(file: File): Promise<string> {
    const { imageRef } = await queue.run(() => uploadSlideImage(deckId, file));
    return imageRef;
  }

  async function replaceImage(file: File) {
    if (!selected || !element || element.type !== "image") return;
    const { id } = element;
    const slideId = selected.id;
    const { imageRef } = await queue.run(() => uploadSlideImage(deckId, file));
    const current = latest.current.find((s) => s.id === slideId);
    if (!current) return;
    history.breakGroup();
    setElements(slideId, updateElement(current.elements, id, { imageRef }));
    history.breakGroup();
  }

  // The id a slide had when history first saw it, and the id it has now.
  const rootId = (id: string) => rootOf.current.get(id) ?? id;
  const currentId = (root: string) => currentOf.current.get(root) ?? root;

  function showSlides(next: SlideDto[]) {
    latest.current = next.map((slide, position) => ({ ...slide, position }));
    setSlides(latest.current);
  }

  /** Creates a slide on the server from a snapshot, restoring activity wording when complete. */
  async function createSlideFromSnapshot(
    snapshot: SlideSnapshot,
    position: number,
    freshElementIds = false,
  ): Promise<SlideDto> {
    const elementsPayload = freshElementIds
      ? cloneElementsWithFreshIds(snapshot.elements)
      : snapshot.elements;
    const slide = await queue.run(() =>
      createSlide(deckId, {
        kind: snapshot.kind,
        position,
        ...(snapshot.kind === "content" && { elements: elementsPayload }),
      }),
    );
    const wording = wordingFromSnapshot(snapshot);
    if (wording) {
      const activity = await queue.run(() => editActivityWording(deckId, slide.id, wording));
      slide.activity = activity;
    }
    return slide;
  }

  /** Puts a slide on the server and in the list, in the place it had. */
  async function recreateSlide(
    snapshot: SlideSnapshot,
    originalId: string,
    select = true,
  ): Promise<SlideDto> {
    const position = Math.min(snapshot.position, latest.current.length);
    const slide = await createSlideFromSnapshot(snapshot, position, false);
    const root = rootId(originalId);
    currentOf.current.set(root, slide.id);
    rootOf.current.set(slide.id, root);
    const next = [...latest.current];
    next.splice(slide.position, 0, slide);
    showSlides(next);
    if (select) selectSlide(slide.id);
    return slide;
  }

  /** Takes a slide off the server and out of the list, and moves the selection to a neighbour. */
  async function removeSlide(slideId: string) {
    await queue.run(() => deleteSlide(deckId, slideId));
    const index = latest.current.findIndex((slide) => slide.id === slideId);
    const rest = latest.current.filter((slide) => slide.id !== slideId);
    showSlides(rest);
    setSelectedId((current) => {
      const next = current === slideId ? (rest[index]?.id ?? rest[index - 1]?.id ?? null) : current;
      setSelectedSlideIds(next ? [next] : []);
      selectionAnchor.current = next;
      return next;
    });
    setElementIds([]);
    setEditingId(null);
  }

  /** Removes multiple slides from the server in sequence and selects a remaining neighbour. */
  async function removeSlidesById(slideIds: string[]) {
    const idSet = new Set(slideIds);
    const targets = latest.current.filter((slide) => idSet.has(slide.id));
    if (targets.length === 0) return;
    const firstIndex = targets[0].position;
    for (const target of targets) {
      await queue.run(() => deleteSlide(deckId, target.id));
    }
    const rest = latest.current.filter((slide) => !idSet.has(slide.id));
    showSlides(rest);
    const next = rest[firstIndex]?.id ?? rest[firstIndex - 1]?.id ?? null;
    setSelectedId(next);
    setSelectedSlideIds(next ? [next] : []);
    selectionAnchor.current = next;
    setElementIds([]);
    setEditingId(null);
  }

  /** What undo and redo do for a slide that was added or copied: take it away, bring it back. */
  function rememberNewSlide(slide: SlideDto) {
    const root = rootId(slide.id);
    let snapshot = snapshotOf(slide);
    history.pushCommand({
      undo: async () => {
        const now = latest.current.find((s) => s.id === currentId(root));
        if (now) snapshot = snapshotOf(now);
        await removeSlide(currentId(root));
      },
      redo: async () => {
        await recreateSlide(snapshot, root);
      },
    });
  }

  /** Undo/redo command for a batch of newly created slides (bulk duplicate or paste). */
  function rememberNewSlides(created: SlideDto[]) {
    if (created.length === 1) {
      rememberNewSlide(created[0]);
      return;
    }
    const entries = created.map((slide) => ({
      root: rootId(slide.id),
      snapshot: snapshotOf(slide),
    }));
    history.pushCommand({
      undo: async () => {
        for (const entry of entries) {
          const now = latest.current.find((s) => s.id === currentId(entry.root));
          if (now) entry.snapshot = snapshotOf(now);
        }
        await removeSlidesById(entries.map((entry) => currentId(entry.root)));
      },
      redo: async () => {
        const sorted = [...entries].sort((a, b) => a.snapshot.position - b.snapshot.position);
        const restored: SlideDto[] = [];
        for (const entry of sorted) {
          restored.push(await recreateSlide(entry.snapshot, entry.root, false));
        }
        if (restored.length > 0)
          selectSlideIds(
            restored.map((s) => s.id),
            restored[0].id,
          );
      },
    });
  }

  function addSlide(kind: SlideKind, positionOverride?: number) {
    setAddOpen(false);
    const position = positionOverride ?? (selectedIndex === -1 ? slides.length : selectedIndex + 1);
    queue
      .run(() => createSlide(deckId, { kind, position }))
      .then((slide) => {
        const next = [...latest.current];
        next.splice(slide.position, 0, slide);
        showSlides(next);
        selectSlide(slide.id);
        rememberNewSlide(slide);
        toast(t("toasts.added"), { tone: "success" });
      }, recover);
  }

  async function duplicateSlideAction(ids = validSelectedIds) {
    const targets = latest.current.filter((slide) => ids.includes(slide.id));
    if (targets.length === 0) return;
    if (latest.current.length + targets.length > DECK_SLIDES_MAX) {
      toast(t("errors.DECK_FULL", { max: DECK_SLIDES_MAX }), { tone: "error" });
      return;
    }
    if (targets.length === 1) {
      queue
        .run(() => duplicateSlide(deckId, targets[0].id))
        .then((slide) => {
          const next = [...latest.current];
          next.splice(slide.position, 0, slide);
          showSlides(next);
          selectSlide(slide.id);
          rememberNewSlide(slide);
          toast(t("toasts.duplicated"), { tone: "success" });
        }, recover);
      return;
    }
    try {
      const created: SlideDto[] = [];
      const working = [...latest.current];
      for (const target of targets) {
        const copy = await queue.run(() => duplicateSlide(deckId, target.id));
        created.push(copy);
        working.splice(copy.position, 0, copy);
      }
      // Group all duplicated slides right after the last selected slide.
      const createdIds = new Set(created.map((s) => s.id));
      const withoutCreated = working.filter((s) => !createdIds.has(s.id));
      const lastTargetId = targets[targets.length - 1].id;
      const anchorPos = withoutCreated.findIndex((s) => s.id === lastTargetId);
      const insertAt = anchorPos === -1 ? withoutCreated.length : anchorPos + 1;
      const reordered = [...withoutCreated];
      reordered.splice(insertAt, 0, ...created);
      const orderedIds = reordered.map((s) => s.id);
      showSlides(reordered);
      await queue.run(() => reorderSlides(deckId, orderedIds));
      const placed = latest.current.filter((s) => createdIds.has(s.id));
      selectSlideIds(
        placed.map((s) => s.id),
        placed[0]?.id,
      );
      rememberNewSlides(placed);
      toast(t("toasts.duplicatedMany", { count: placed.length }), { tone: "success" });
    } catch (error) {
      recover(error);
    }
  }

  async function applyOrder(slideIds: string[]) {
    const byId = new Map(latest.current.map((slide) => [slide.id, slide]));
    showSlides(slideIds.flatMap((id) => byId.get(id) ?? []));
    await queue.run(() => reorderSlides(deckId, slideIds));
  }

  function reorder(slideIds: string[]) {
    const before = latest.current.map((slide) => rootId(slide.id));
    const after = slideIds.map(rootId);
    applyOrder(slideIds).then(() => undefined, recover);
    history.pushCommand({
      undo: () => applyOrder(before.map(currentId)),
      redo: () => applyOrder(after.map(currentId)),
    });
  }

  function moveSlide(delta: -1 | 1) {
    const next = moveSelectedSlides(
      slides.map((slide) => slide.id),
      validSelectedIds,
      delta,
    );
    if (next) reorder(next);
  }

  /** No confirmation: Undo brings the slide(s) back, in their exact places and with content. */
  async function deleteSlideAction(ids = validSelectedIds) {
    const targets = latest.current.filter((slide) => ids.includes(slide.id));
    if (targets.length === 0) return;
    if (targets.length === 1) {
      const target = targets[0];
      const snapshot = snapshotOf(target);
      const root = rootId(target.id);
      try {
        await removeSlide(target.id);
      } catch (error) {
        recover(error);
        return;
      }
      history.pushCommand({
        undo: async () => {
          await recreateSlide(snapshot, root);
        },
        redo: () => removeSlide(currentId(root)),
      });
      toast(t("toasts.deleted"), {
        tone: "success",
        action: { label: t("toasts.undo"), onClick: () => void undo() },
      });
      return;
    }

    const entries = targets.map((target) => ({
      id: target.id,
      root: rootId(target.id),
      snapshot: snapshotOf(target),
    }));
    try {
      await removeSlidesById(entries.map((entry) => entry.id));
    } catch (error) {
      recover(error);
      return;
    }
    history.pushCommand({
      undo: async () => {
        const sorted = [...entries].sort((a, b) => a.snapshot.position - b.snapshot.position);
        const restored: SlideDto[] = [];
        for (const entry of sorted) {
          restored.push(await recreateSlide(entry.snapshot, entry.root, false));
        }
        if (restored.length > 0)
          selectSlideIds(
            restored.map((s) => s.id),
            restored[0].id,
          );
      },
      redo: () => removeSlidesById(entries.map((entry) => currentId(entry.root))),
    });
    toast(t("toasts.deletedMany", { count: entries.length }), {
      tone: "success",
      action: { label: t("toasts.undo"), onClick: () => void undo() },
    });
  }

  function copySlidesAction(ids = validSelectedIds) {
    const targets = latest.current.filter((slide) => ids.includes(slide.id));
    if (targets.length === 0) return;
    const snapshots = targets.map(snapshotOf);
    setCopiedSlides(snapshots);
    writeSlideClipboard(snapshots);
    toast(
      snapshots.length === 1
        ? t("toasts.copied")
        : t("toasts.copiedMany", { count: snapshots.length }),
      { tone: "success" },
    );
  }

  async function pasteSlidesAction(afterSlideId?: string | null) {
    const source = copiedSlides.length > 0 ? copiedSlides : readSlideClipboard();
    if (source.length === 0) return;
    if (latest.current.length + source.length > DECK_SLIDES_MAX) {
      toast(t("errors.DECK_FULL", { max: DECK_SLIDES_MAX }), { tone: "error" });
      return;
    }

    let insertAt = latest.current.length;
    if (afterSlideId) {
      const idx = latest.current.findIndex((slide) => slide.id === afterSlideId);
      if (idx !== -1) insertAt = idx + 1;
    } else if (validSelectedIds.length > 0) {
      const indices = validSelectedIds
        .map((id) => latest.current.findIndex((slide) => slide.id === id))
        .filter((idx) => idx !== -1);
      if (indices.length > 0) insertAt = Math.max(...indices) + 1;
    }

    try {
      const created: SlideDto[] = [];
      for (const [offset, snap] of source.entries()) {
        const slide = await createSlideFromSnapshot(snap, insertAt + offset, true);
        created.push(slide);
      }
      const next = [...latest.current];
      next.splice(insertAt, 0, ...created);
      showSlides(next);
      const placed = latest.current.filter((s) => created.some((c) => c.id === s.id));
      selectSlideIds(
        placed.map((s) => s.id),
        placed[0]?.id,
      );
      rememberNewSlides(placed);
      toast(
        placed.length === 1 ? t("toasts.pasted") : t("toasts.pastedMany", { count: placed.length }),
        { tone: "success" },
      );
    } catch (error) {
      recover(error);
    }
  }

  // Puts a slide's elements back as they were, and shows that slide.
  function applyElements(root: string, next: SlideElement[]) {
    const slideId = currentId(root);
    // The slide is gone, so the step cannot be applied and stays where it was.
    if (!latest.current.some((slide) => slide.id === slideId)) throw new Error("slide missing");
    applying.current = true;
    try {
      setElements(slideId, next);
    } finally {
      applying.current = false;
    }
    setSelectedId(slideId);
    setElementIds([]);
    setEditingId(null);
  }

  // One step at a time: a step that asks the server must finish before the next one starts, or
  // it would look for a slide that is not back yet.
  const turn = useRef<Promise<void>>(Promise.resolve());
  const waiting = useRef(0);
  function inOrder(step: () => Promise<void> | void) {
    // A canvas step is done at once. A slide step asks the server and returns a promise; the
    // steps after it queue up behind it.
    let result: Promise<void> | void;
    try {
      result = waiting.current === 0 ? step() : turn.current.then(step);
    } catch (error) {
      recover(error);
      return;
    }
    if (!result) return;
    waiting.current++;
    turn.current = result.catch(recover).finally(() => {
      waiting.current--;
    });
  }

  const undo = () => inOrder(() => history.undo(applyElements));
  const redo = () => inOrder(() => history.redo(applyElements));

  // Keyboard shortcuts: Undo/Redo, plus Copy/Paste/Select-all/Delete for slides.
  // Text inputs keep their own native shortcuts.
  const keys = useRef({
    undo,
    redo,
    copySlides: () => copySlidesAction(),
    pasteSlides: () => pasteSlidesAction(),
    deleteSlides: () => deleteSlideAction(),
    selectAllSlides: () =>
      selectSlideIds(
        latest.current.map((s) => s.id),
        selectedId ?? undefined,
      ),
    clearBulkSelection: () => selectedId && selectSlide(selectedId),
    hasSelectedSlides: false,
    hasBulkSelection: false,
    hasElementSelection: false,
    hasClipboard: false,
  });
  useEffect(() => {
    keys.current = {
      undo,
      redo,
      copySlides: () => copySlidesAction(),
      pasteSlides: () => pasteSlidesAction(),
      deleteSlides: () => deleteSlideAction(),
      selectAllSlides: () =>
        selectSlideIds(
          latest.current.map((s) => s.id),
          selectedId ?? undefined,
        ),
      clearBulkSelection: () => selectedId && selectSlide(selectedId),
      hasSelectedSlides: validSelectedIds.length > 0,
      hasBulkSelection: validSelectedIds.length > 1,
      hasElementSelection: elementIds.length > 0,
      hasClipboard: copiedSlides.length > 0 || readSlideClipboard().length > 0,
    };
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (["TEXTAREA", "INPUT", "SELECT"].includes(target.tagName) || target.isContentEditable)
      ) {
        return;
      }
      const inExplorer = Boolean(target && navRef.current?.contains(target));
      const key = event.key.toLowerCase();

      if (event.ctrlKey || event.metaKey) {
        if (event.altKey) return;
        if (key === "z" && !event.shiftKey) {
          event.preventDefault();
          void keys.current.undo();
        } else if ((key === "z" && event.shiftKey) || key === "y") {
          event.preventDefault();
          void keys.current.redo();
        } else if (key === "c" && !event.shiftKey) {
          const textSelection = window.getSelection?.()?.toString() ?? "";
          if (
            !textSelection &&
            keys.current.hasSelectedSlides &&
            (!keys.current.hasElementSelection || inExplorer)
          ) {
            event.preventDefault();
            keys.current.copySlides();
          }
        } else if (key === "v" && !event.shiftKey) {
          if (keys.current.hasClipboard && (!keys.current.hasElementSelection || inExplorer)) {
            event.preventDefault();
            void keys.current.pasteSlides();
          }
        } else if (key === "a" && !event.shiftKey && inExplorer && latest.current.length > 0) {
          event.preventDefault();
          keys.current.selectAllSlides();
        }
        return;
      }

      if (
        (event.key === "Delete" || event.key === "Backspace") &&
        inExplorer &&
        keys.current.hasSelectedSlides
      ) {
        event.preventDefault();
        void keys.current.deleteSlides();
      } else if (event.key === "Escape" && inExplorer && keys.current.hasBulkSelection) {
        event.preventDefault();
        keys.current.clearBulkSelection();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const header = (
    <SessionHeader leading="back" title={title || tPages("deckEditor.title")}>
      {load.status === "ready" && (
        <>
          <SaveIndicator queue={queue} />
          <Button
            disabled={starting || pdf.busy}
            onClick={async () => {
              if (
                [...pollDrafts.values()].some((draft) => !isPollComplete(draft)) ||
                [...cloudDrafts.values()].some((draft) => !isWordCloudComplete(draft))
              ) {
                toast(t("errors.DECK_INCOMPLETE"), { tone: "error" });
                return;
              }
              setStarting(true);
              try {
                await queue.flush();
                const session = await startSession(deckId);
                router.push(`/host/${session.id}`);
              } catch (error) {
                setStarting(false);
                if (error instanceof ApiError && error.code === "DECK_INCOMPLETE")
                  toast(t("errors.DECK_INCOMPLETE"), { tone: "error" });
                else if (error instanceof ApiError && error.code === "IMPORT_RUNNING")
                  toast(t("errors.IMPORT_RUNNING"), { tone: "error" });
                else toast(t("errors.generic"), { tone: "error" });
              }
            }}
          >
            {starting ? t("session.starting") : t("session.start")}
          </Button>
        </>
      )}
    </SessionHeader>
  );

  const message = useMemo(() => {
    if (load.status === "loading") return <LoadingState label={tStates("loading")} />;
    if (load.status === "notFound") {
      return (
        <ErrorState
          title={tStates("notFoundTitle")}
          description={t("notFound")}
          actions={<Button onClick={() => router.push("/decks")}>{tCommon("backHome")}</Button>}
        />
      );
    }
    if (load.status === "error") {
      return (
        <ErrorState
          title={tStates("errorTitle")}
          description={tStates("errorDescription")}
          actions={
            <Button
              onClick={() => {
                setLoad({ status: "loading" });
                setAttempt((n) => n + 1);
              }}
            >
              {tStates("retry")}
            </Button>
          }
        />
      );
    }
    return null;
  }, [load.status, router, t, tCommon, tStates]);

  if (message) {
    return (
      <>
        {header}
        {message}
      </>
    );
  }

  const addButton = (
    <Button variant="secondary" fullWidth onClick={() => setAddOpen(true)}>
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <path d="M12 5v14M5 12h14" />
      </svg>
      {t("add.button")}
    </Button>
  );

  const slideIds = slides.map((slide) => slide.id);
  const canMoveUp = moveSelectedSlides(slideIds, validSelectedIds, -1) !== null;
  const canMoveDown = moveSelectedSlides(slideIds, validSelectedIds, 1) !== null;
  const canPaste = copiedSlides.length > 0;
  const canDuplicateSelected =
    validSelectedIds.length > 0 && slides.length + validSelectedIds.length <= DECK_SLIDES_MAX;

  return (
    // From lg up the editor is exactly one screen tall: the header and the toolbar keep their
    // height, the slide takes what is left, and the slide list and side panel scroll on their own.
    <div className="flex min-h-0 flex-1 flex-col lg:h-dvh lg:flex-none lg:overflow-hidden">
      {header}
      <ImportProgress state={pdf.state} onRetry={retryImportPages} onDismiss={pdf.dismiss} />
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <nav
          ref={navRef}
          aria-label={tPages("deckEditor.title")}
          className="flex shrink-0 flex-col gap-2 border-b border-neutral-200 bg-background p-2 lg:min-h-0 lg:w-44 lg:border-r lg:border-b-0 xl:w-48"
        >
          {validSelectedIds.length > 1 && (
            <div className="flex items-center justify-between gap-1 rounded-md bg-primary-50 px-2 py-1 text-xs font-semibold text-primary-700">
              <span>{t("selection.count", { count: validSelectedIds.length })}</span>
              <button
                type="button"
                aria-label={t("selection.clear")}
                onClick={() => selectedId && selectSlide(selectedId)}
                className="grid size-5 place-items-center rounded text-primary-700 hover:bg-primary-100 focus-visible:outline-2 focus-visible:outline-ring"
              >
                ×
              </button>
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-0.5 max-lg:max-h-48">
            <SlideList
              slides={slides}
              selectedId={selectedId}
              selectedIds={validSelectedIds}
              onSelect={selectSlide}
              onSelectIds={selectSlideIds}
              onContextMenu={openSlideContextMenu}
              onReorder={reorder}
            />
          </div>
          {addButton}
        </nav>

        <main className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 p-3 lg:p-4">
          {selected ? (
            <>
              <div
                role="toolbar"
                aria-label={t("toolbar.label")}
                className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2"
              >
                {selected.kind === "content" && (
                  <InsertBar
                    disabled={
                      selected.elements.length >= SLIDE_ELEMENTS_MAX || !!selected.importStatus
                    }
                    onInsert={insertElement}
                    onInsertImage={insertImage}
                    onImageRejected={rejectImage}
                  />
                )}
                <div className="ml-auto flex items-center gap-1.5">
                  <p className="mr-1.5 text-sm whitespace-nowrap text-muted">
                    {t("toolbar.counter", { current: selectedIndex + 1, total: slides.length })}
                  </p>
                  <IconButton
                    compact
                    label={t("toolbar.undo")}
                    disabled={undoable[0] !== "1"}
                    onClick={() => void undo()}
                  >
                    <UndoIcon />
                  </IconButton>
                  <IconButton
                    compact
                    label={t("toolbar.redo")}
                    disabled={undoable[1] !== "1"}
                    onClick={() => void redo()}
                  >
                    <RedoIcon />
                  </IconButton>
                  <IconButton
                    compact
                    label={t("toolbar.moveUp")}
                    disabled={!canMoveUp}
                    onClick={() => moveSlide(-1)}
                  >
                    <ArrowUpIcon />
                  </IconButton>
                  <IconButton
                    compact
                    label={t("toolbar.moveDown")}
                    disabled={!canMoveDown}
                    onClick={() => moveSlide(1)}
                  >
                    <ArrowDownIcon />
                  </IconButton>
                  <IconButton
                    compact
                    label={t("toolbar.duplicate")}
                    disabled={!canDuplicateSelected}
                    onClick={() => void duplicateSlideAction()}
                  >
                    <DuplicateIcon />
                  </IconButton>
                  <IconButton
                    compact
                    danger
                    label={t("toolbar.delete")}
                    onClick={() => void deleteSlideAction()}
                  >
                    <TrashIcon />
                  </IconButton>
                </div>
              </div>

              {/* On a wide screen this box is as big as the room left, and the slide is the
                  largest 16:9 that fits it, so it never needs a scroll. Below lg it just fills
                  the width and the page scrolls. */}
              <div className="min-h-0 flex-1 lg:grid lg:place-items-center lg:[container-type:size]">
                <div className="relative mx-auto w-full max-w-240 lg:w-[min(100cqw,calc(100cqh*16/9))] lg:max-w-none">
                  {selected.importStatus && (
                    <div
                      role="status"
                      className="absolute inset-0 z-10 grid place-items-center rounded-lg bg-background p-4 text-center"
                    >
                      {selected.importStatus === "pending" ? (
                        <p className="flex items-center gap-2 font-medium text-primary-700">
                          <span
                            aria-hidden="true"
                            className="size-5 animate-spin rounded-full border-2 border-primary-100 border-t-primary-500 motion-reduce:animate-none"
                          />
                          {tImport("pagePending")}
                        </p>
                      ) : (
                        <div className="flex flex-col items-center gap-2">
                          <p className="font-medium text-warning-800">{tImport("pageFailed")}</p>
                          {pdf.state.phase === "finished" && (
                            <Button variant="secondary" onClick={retryImportPages}>
                              {tImport("retry")}
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                  {selected.kind === "content" ? (
                    <SlideCanvas
                      key={selected.id}
                      ref={canvas}
                      slide={selected}
                      selectedIds={elementIds}
                      editingId={editingId}
                      onSelect={(ids) => {
                        history.breakGroup();
                        setElementIds(ids);
                        if (editingId && !ids.includes(editingId)) setEditingId(null);
                      }}
                      onEditing={(id) => {
                        history.breakGroup();
                        setEditingId(id);
                      }}
                      onGestureEnd={() => history.breakGroup()}
                      onChange={(next) => setElements(selected.id, next)}
                      onDelete={deleteElements}
                      onDuplicate={duplicateElements}
                    />
                  ) : (
                    <LiveStage
                      slide={{
                        ...selected,
                        activity: selected.activity && {
                          ...selected.activity,
                          allowAnswerChange: false,
                        },
                      }}
                      now={0}
                      className="shadow-sm"
                    />
                  )}
                </div>
              </div>
            </>
          ) : (
            <EmptyState
              title={t("empty.title")}
              description={t("empty.description")}
              action={addButton}
            />
          )}
        </main>

        {selected && (
          <aside className="shrink-0 overflow-y-auto overscroll-contain border-t border-neutral-200 bg-background p-3 lg:min-h-0 lg:w-72 lg:border-t-0 lg:border-l xl:w-80">
            {selected.kind === "poll" ? (
              <PollEditor
                key={selected.id}
                initial={pollDrafts.get(selected.id) ?? pollDraftOf(selected)}
                onChange={(draft) => changePoll(selected.id, draft)}
                onUploadImage={uploadActivityImage}
              />
            ) : selected.kind === "word_cloud" ? (
              <WordCloudEditor
                key={selected.id}
                initial={cloudDrafts.get(selected.id) ?? wordCloudDraftOf(selected)}
                onChange={(draft) => changeWordCloud(selected.id, draft)}
                onUploadImage={uploadActivityImage}
              />
            ) : (
              <ElementPanel
                key={`${selected.id}:${picked.map((el) => el.id).join(",")}`}
                slide={selected}
                selected={element}
                selectedIds={picked.map((el) => el.id)}
                onSelect={(id, additive) => {
                  setElementIds(
                    additive
                      ? elementIds.includes(id)
                        ? elementIds.filter((other) => other !== id)
                        : [...elementIds, id]
                      : [id],
                  );
                  setEditingId(null);
                }}
                onChange={changeElement}
                onAlign={alignElement}
                onLayer={layerElement}
                onDuplicate={() => duplicateElements()}
                onDelete={() => deleteElements()}
                onUploadImage={replaceImage}
              />
            )}
          </aside>
        )}
      </div>

      {addOpen && (
        <AddSlideDialog
          onAdd={addSlide}
          onImportPdf={importPdf}
          importDisabled={pdf.busy}
          onClose={() => setAddOpen(false)}
        />
      )}

      {contextMenu && (
        <SlideContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          selectedCount={validSelectedIds.length}
          totalSlides={slides.length}
          hasTargetSlide={contextMenu.targetId !== null}
          canPaste={canPaste}
          canDuplicate={canDuplicateSelected}
          canMoveUp={canMoveUp}
          canMoveDown={canMoveDown}
          onCopy={() => copySlidesAction()}
          onPaste={() => void pasteSlidesAction(contextMenu.targetId)}
          onDuplicate={() => void duplicateSlideAction()}
          onMoveUp={() => moveSlide(-1)}
          onMoveDown={() => moveSlide(1)}
          onInsertBlankAfter={() => {
            const idx = contextMenu.targetId
              ? slides.findIndex((slide) => slide.id === contextMenu.targetId)
              : selectedIndex;
            addSlide("content", idx === -1 ? slides.length : idx + 1);
          }}
          onSelectAll={() => selectSlideIds(slideIds, selectedId ?? slideIds[0])}
          onRemove={() => void deleteSlideAction()}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
}
