"use client";

import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useTranslations } from "next-intl";
import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { SlideDto } from "@moddeck/shared";
import { SlideRenderer } from "@/components/content/SlideRenderer";
import { cn } from "@/lib/cn";
import { reorderDraggedSlides } from "@/lib/editor/slide-selection";

export interface SlideSelectModifiers {
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
}

const MARQUEE_THRESHOLD = 4;

interface MarqueeVisual {
  left: number;
  top: number;
  width: number;
  height: number;
}

// A page that the PDF import has not filled in yet, or could not.
function ImportBadge({ status }: { status: "pending" | "failed" }) {
  return (
    <span
      aria-hidden="true"
      className="absolute inset-0.5 grid place-items-center rounded-md bg-background/70"
    >
      {status === "pending" ? (
        <span className="size-6 animate-spin rounded-full border-2 border-primary-100 border-t-primary-500 motion-reduce:animate-none" />
      ) : (
        <span className="grid size-6 place-items-center rounded-full bg-warning-500 text-sm font-bold text-white">
          !
        </span>
      )}
    </span>
  );
}

const SlideItem = memo(function SlideItem({
  slide,
  number,
  active,
  selected,
  multiSelected,
  onSelect,
  onContextMenu,
}: {
  slide: SlideDto;
  number: number;
  active: boolean;
  selected: boolean;
  multiSelected: boolean;
  onSelect: (slideId: string, modifiers?: SlideSelectModifiers) => void;
  onContextMenu: (event: ReactMouseEvent, slideId: string) => void;
}) {
  const t = useTranslations("editor");
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: slide.id });

  // Modifier clicks/drags belong to multi-select and marquee selection, not drag-to-reorder.
  const buttonListeners = useMemo(() => {
    if (!listeners) return undefined;
    const origPointerDown = listeners.onPointerDown;
    return {
      ...listeners,
      onPointerDown: (event: ReactPointerEvent) => {
        if (event.shiftKey || event.ctrlKey || event.metaKey || event.button !== 0) return;
        origPointerDown?.(event);
      },
    };
  }, [listeners]);

  return (
    <li
      ref={setNodeRef}
      data-slide-item={slide.id}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onContextMenu(event, slide.id);
      }}
      className={cn("relative flex gap-2", isDragging && "z-10 opacity-70")}
    >
      <span aria-hidden="true" className="w-5 shrink-0 pt-1 text-right text-sm text-muted">
        {number}
      </span>
      <button
        type="button"
        ref={setActivatorNodeRef}
        data-slide-thumb=""
        data-selected={selected ? "true" : undefined}
        {...attributes}
        {...buttonListeners}
        role="button"
        aria-current={active ? "true" : undefined}
        aria-label={
          t("slideLabel", { number, kind: t(`kinds.${slide.kind}`) }) +
          (slide.importStatus ? `, ${t(`import.thumb.${slide.importStatus}`)}` : "")
        }
        onClick={(event) =>
          onSelect(slide.id, {
            shiftKey: event.shiftKey,
            ctrlKey: event.ctrlKey,
            metaKey: event.metaKey,
          })
        }
        className={cn(
          "relative min-w-0 flex-1 touch-none rounded-lg p-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          active
            ? "ring-2 ring-primary-500"
            : selected
              ? "bg-primary-50/70 ring-2 ring-primary-400"
              : "hover:ring-2 hover:ring-neutral-300",
        )}
      >
        <SlideRenderer slide={slide} mode="thumbnail" />
        {multiSelected && selected && (
          <span
            aria-hidden="true"
            className="absolute top-1.5 left-1.5 grid size-4.5 place-items-center rounded-full bg-primary-500 text-white shadow-xs"
          >
            <svg
              width="11"
              height="11"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="3.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="20 6 9 17 4 12" />
            </svg>
          </span>
        )}
        {slide.importStatus && <ImportBadge status={slide.importStatus} />}
      </button>
    </li>
  );
});

/**
 * MD-15 H02 slide list: numbered thumbnails, drag to reorder, multi-select (Ctrl/Cmd-click,
 * Shift-click, or marquee mouse cover), and right-click context menu.
 */
export function SlideList({
  slides,
  selectedId,
  selectedIds,
  onSelect,
  onSelectIds,
  onContextMenu,
  onReorder,
}: {
  slides: SlideDto[];
  selectedId: string | null;
  selectedIds: string[];
  onSelect: (slideId: string, modifiers?: SlideSelectModifiers) => void;
  onSelectIds: (slideIds: string[], activeId?: string) => void;
  onContextMenu: (event: ReactMouseEvent, slideId: string | null) => void;
  onReorder: (slideIds: string[]) => void;
}) {
  const t = useTranslations("editor.drag");
  const ids = useMemo(() => slides.map((slide) => slide.id), [slides]);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const multiSelected = selectedIds.length > 1;
  const containerRef = useRef<HTMLDivElement>(null);
  const [marquee, setMarquee] = useState<MarqueeVisual | null>(null);
  const suppressClick = useRef(false);

  const marqueeState = useRef<{
    startX: number;
    startY: number;
    base: string[];
    moved: boolean;
    lastHitKey: string;
  } | null>(null);

  const onSelectIdsRef = useRef(onSelectIds);
  useEffect(() => {
    onSelectIdsRef.current = onSelectIds;
  });

  useEffect(() => {
    function handleMove(event: PointerEvent) {
      const state = marqueeState.current;
      const container = containerRef.current;
      if (!state || !container) return;

      const dx = event.clientX - state.startX;
      const dy = event.clientY - state.startY;
      if (!state.moved && Math.hypot(dx, dy) < MARQUEE_THRESHOLD) return;
      state.moved = true;

      const boxLeft = Math.min(state.startX, event.clientX);
      const boxRight = Math.max(state.startX, event.clientX);
      const boxTop = Math.min(state.startY, event.clientY);
      const boxBottom = Math.max(state.startY, event.clientY);

      const hostRect = container.getBoundingClientRect();
      setMarquee({
        left: boxLeft - hostRect.left,
        top: boxTop - hostRect.top,
        width: boxRight - boxLeft,
        height: boxBottom - boxTop,
      });

      const items = container.querySelectorAll<HTMLElement>("[data-slide-item]");
      const hit: string[] = [];
      items.forEach((item) => {
        const id = item.getAttribute("data-slide-item");
        if (!id) return;
        const rect = item.getBoundingClientRect();
        const overlaps =
          rect.left <= boxRight &&
          rect.right >= boxLeft &&
          rect.top <= boxBottom &&
          rect.bottom >= boxTop;
        if (overlaps) hit.push(id);
      });

      const next = [...new Set([...state.base, ...hit])];
      const key = next.join(",");
      if (key !== state.lastHitKey && next.length > 0) {
        state.lastHitKey = key;
        onSelectIdsRef.current(next, hit[hit.length - 1] ?? next[0]);
      }
    }

    function handleUp() {
      const state = marqueeState.current;
      if (!state) return;
      if (state.moved) {
        suppressClick.current = true;
        setTimeout(() => {
          suppressClick.current = false;
        }, 0);
      }
      marqueeState.current = null;
      setMarquee(null);
    }

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleUp);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleUp);
    };
  }, []);

  const sensors = useSensors(
    // A small distance keeps a plain click a click.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      // Enter stays a normal click on the button; only Space drags.
      keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space"] },
    }),
  );

  const place = (id: string | number) => ids.indexOf(String(id)) + 1;
  const announcements: Announcements = {
    onDragStart: ({ active }) => t("picked", { from: place(active.id) }),
    onDragOver: ({ active, over }) =>
      over ? t("over", { from: place(active.id), to: place(over.id) }) : undefined,
    onDragEnd: ({ active, over }) =>
      t("dropped", { from: place(active.id), to: place(over?.id ?? active.id) }),
    onDragCancel: () => t("cancelled"),
  };

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const next = reorderDraggedSlides(ids, selectedIds, String(active.id), String(over.id));
    if (next !== ids) onReorder(next);
  }

  function handleContainerPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const onThumb = Boolean((event.target as HTMLElement).closest("[data-slide-thumb]"));
    // Dragging on empty space / number gutter / gaps starts marquee selection immediately.
    // Holding Shift also lets marquee selection start directly over thumbnails.
    if (onThumb && !event.shiftKey) return;
    const additive = event.ctrlKey || event.metaKey;
    marqueeState.current = {
      startX: event.clientX,
      startY: event.clientY,
      base: additive ? selectedIds : [],
      moved: false,
      lastHitKey: "",
    };
  }

  return (
    <div
      ref={containerRef}
      data-slide-explorer=""
      onPointerDown={handleContainerPointerDown}
      onClickCapture={(event) => {
        if (suppressClick.current) {
          event.stopPropagation();
          event.preventDefault();
          suppressClick.current = false;
        }
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        onContextMenu(event, null);
      }}
      className="relative min-h-full select-none px-0.5 pb-10"
    >
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={onDragEnd}
        accessibility={{
          announcements,
          screenReaderInstructions: { draggable: t("instructions") },
        }}
      >
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          <ol className="flex flex-col gap-3">
            {slides.map((slide, index) => (
              <SlideItem
                key={slide.id}
                slide={slide}
                number={index + 1}
                active={slide.id === selectedId}
                selected={selectedSet.has(slide.id)}
                multiSelected={multiSelected}
                onSelect={onSelect}
                onContextMenu={onContextMenu}
              />
            ))}
          </ol>
        </SortableContext>
      </DndContext>

      {marquee && (
        <span
          aria-hidden="true"
          data-slide-marquee=""
          className="pointer-events-none absolute z-20 rounded-xs border border-primary-500 bg-primary-500/15"
          style={{
            left: marquee.left,
            top: marquee.top,
            width: marquee.width,
            height: marquee.height,
          }}
        />
      )}
    </div>
  );
}
