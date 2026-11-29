import { arrayMove } from "@dnd-kit/sortable";
import {
  POLL_OPTIONS_MIN,
  type ActivityWordingBody,
  type SlideDto,
  type SlideElement,
  type SlideKind,
} from "@moddeck/shared";

export interface SlideSnapshot {
  kind: SlideKind;
  position: number;
  elements: SlideElement[];
  activity: SlideDto["activity"];
}

const CLIPBOARD_STORAGE_KEY = "moddeck:slide-clipboard";

/** Deep snapshot of a slide for undo/redo and copy/paste. */
export function snapshotOf(slide: SlideDto): SlideSnapshot {
  return {
    kind: slide.kind,
    position: slide.position,
    elements: slide.elements.map((el) => ({ ...el })),
    activity: slide.activity
      ? {
          ...slide.activity,
          options: slide.activity.options.map((opt) => ({ ...opt })),
        }
      : null,
  };
}

/** Clones slide elements with fresh UUIDs so pasted slides never reuse element ids. */
export function cloneElementsWithFreshIds(elements: SlideElement[]): SlideElement[] {
  return elements.map((el) => ({ ...el, id: crypto.randomUUID() }));
}

/**
 * Builds a valid PATCH /activity payload from a snapshot, or null when the activity does not
 * yet satisfy the API validation rules (for example an empty draft poll).
 */
export function wordingFromSnapshot(snapshot: SlideSnapshot): ActivityWordingBody | null {
  const { activity } = snapshot;
  if (!activity) return null;
  const prompt = activity.prompt.trim();
  if (!prompt) return null;

  if (snapshot.kind === "poll") {
    const options = activity.options
      .map(({ label }) => ({ label: label.trim() }))
      .filter((opt) => opt.label.length > 0);
    if (options.length < POLL_OPTIONS_MIN) return null;
    return {
      prompt,
      options,
      imageRef: activity.imageRef,
      imageWithResults: activity.imageWithResults,
    };
  }

  if (snapshot.kind === "word_cloud") {
    return {
      prompt,
      maxEntries: activity.maxEntries,
      imageRef: activity.imageRef,
      imageWithResults: activity.imageWithResults,
    };
  }

  return null;
}

/** Persists copied slides in sessionStorage so copy/paste also works across decks in the tab. */
export function writeSlideClipboard(snapshots: SlideSnapshot[]): void {
  try {
    sessionStorage.setItem(CLIPBOARD_STORAGE_KEY, JSON.stringify(snapshots));
  } catch {
    // Storage may be unavailable in private browsing or restricted contexts.
  }
}

export function readSlideClipboard(): SlideSnapshot[] {
  try {
    const raw = sessionStorage.getItem(CLIPBOARD_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SlideSnapshot =>
        typeof item === "object" &&
        item !== null &&
        "kind" in item &&
        "elements" in item &&
        Array.isArray((item as SlideSnapshot).elements),
    );
  } catch {
    return [];
  }
}

/** Range selection between `anchorId` and `targetId` in deck order. */
export function selectSlideRange(
  orderedIds: string[],
  anchorId: string | null,
  targetId: string,
): string[] {
  const to = orderedIds.indexOf(targetId);
  if (to === -1) return [];
  const from = anchorId ? orderedIds.indexOf(anchorId) : -1;
  if (from === -1) return [targetId];
  const start = Math.min(from, to);
  const end = Math.max(from, to);
  return orderedIds.slice(start, end + 1);
}

/** Ctrl/Cmd+Click toggle that preserves deck order and keeps at least one slide selected. */
export function toggleSlideSelection(
  orderedIds: string[],
  current: string[],
  targetId: string,
): { ids: string[]; activeId: string } {
  const set = new Set(current.filter((id) => orderedIds.includes(id)));
  if (set.has(targetId)) {
    if (set.size > 1) set.delete(targetId);
  } else if (orderedIds.includes(targetId)) {
    set.add(targetId);
  }
  const ids = orderedIds.filter((id) => set.has(id));
  const activeId = set.has(targetId) ? targetId : (ids[0] ?? targetId);
  return { ids, activeId };
}

/**
 * Moves one or more selected slides up (-1) or down (+1) by one slot.
 * Returns null if the selection is already touching that edge.
 */
export function moveSelectedSlides(
  orderedIds: string[],
  selectedIds: string[],
  delta: -1 | 1,
): string[] | null {
  const picked = new Set(selectedIds);
  const indices = orderedIds.flatMap((id, index) => (picked.has(id) ? [index] : []));
  if (indices.length === 0) return null;
  if (delta === -1 && indices[0] === 0) return null;
  if (delta === 1 && indices[indices.length - 1] === orderedIds.length - 1) return null;

  const next = [...orderedIds];
  if (delta === -1) {
    for (let i = 1; i < next.length; i++) {
      if (picked.has(next[i]) && !picked.has(next[i - 1])) {
        [next[i - 1], next[i]] = [next[i], next[i - 1]];
      }
    }
  } else {
    for (let i = next.length - 2; i >= 0; i--) {
      if (picked.has(next[i]) && !picked.has(next[i + 1])) {
        [next[i], next[i + 1]] = [next[i + 1], next[i]];
      }
    }
  }
  return next;
}

/**
 * Reorders slides on drag-end. Dragging a slide that belongs to a multi-selection moves the
 * entire selected group together in relative order.
 */
export function reorderDraggedSlides(
  orderedIds: string[],
  selectedIds: string[],
  activeId: string,
  overId: string,
): string[] {
  const from = orderedIds.indexOf(activeId);
  const to = orderedIds.indexOf(overId);
  if (from === -1 || to === -1 || from === to) return orderedIds;

  const picked = new Set(selectedIds);
  if (picked.size <= 1 || !picked.has(activeId)) {
    return arrayMove(orderedIds, from, to);
  }
  if (picked.has(overId)) return orderedIds;

  const movingDown = to > from;
  const block = orderedIds.filter((id) => picked.has(id));
  const rest = orderedIds.filter((id) => !picked.has(id));
  const overInRest = rest.indexOf(overId);
  if (overInRest === -1) return orderedIds;
  const insertAt = movingDown ? overInRest + 1 : overInRest;
  rest.splice(insertAt, 0, ...block);
  return rest;
}
