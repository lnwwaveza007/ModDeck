"use client";

import { useTranslations } from "next-intl";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { ArrowDownIcon, ArrowUpIcon, DuplicateIcon, TrashIcon } from "./ActionIcons";

export interface SlideContextMenuProps {
  x: number;
  y: number;
  selectedCount: number;
  totalSlides: number;
  hasTargetSlide: boolean;
  canPaste: boolean;
  canDuplicate: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onCopy: () => void;
  onPaste: () => void;
  onDuplicate: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onInsertBlankAfter: () => void;
  onSelectAll: () => void;
  onRemove: () => void;
  onClose: () => void;
}

const VIEWPORT_PADDING = 8;

/**
 * Floating context menu for the slide explorer (right-click on one slide, a bulk selection,
 * or the list background). Clamps itself inside the viewport and closes on outside click or Esc.
 */
export function SlideContextMenu({
  x,
  y,
  selectedCount,
  totalSlides,
  hasTargetSlide,
  canPaste,
  canDuplicate,
  canMoveUp,
  canMoveDown,
  onCopy,
  onPaste,
  onDuplicate,
  onMoveUp,
  onMoveDown,
  onInsertBlankAfter,
  onSelectAll,
  onRemove,
  onClose,
}: SlideContextMenuProps) {
  const t = useTranslations("editor.contextMenu");
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const maxLeft = Math.max(VIEWPORT_PADDING, window.innerWidth - rect.width - VIEWPORT_PADDING);
    const maxTop = Math.max(VIEWPORT_PADDING, window.innerHeight - rect.height - VIEWPORT_PADDING);
    setPos({
      left: Math.min(Math.max(VIEWPORT_PADDING, x), maxLeft),
      top: Math.min(Math.max(VIEWPORT_PADDING, y), maxTop),
    });
  }, [x, y]);

  useEffect(() => {
    const onMouseDown = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    const onWindowChange = () => onClose();
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onWindowChange);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onWindowChange);
    };
  }, [onClose]);

  const run = (action: () => void) => () => {
    onClose();
    action();
  };

  const bulk = selectedCount > 1;
  const hasSelection = selectedCount > 0;
  const itemClass =
    "flex h-9 w-full items-center gap-2.5 px-3 text-left text-sm font-medium hover:bg-neutral-100 focus-visible:bg-neutral-100 focus-visible:outline-none disabled:pointer-events-none disabled:text-neutral-400";

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={t("label")}
      style={{ left: pos.left, top: pos.top }}
      onContextMenu={(event) => event.preventDefault()}
      className="fixed z-50 flex w-56 flex-col overflow-hidden rounded-lg border border-neutral-200 bg-background py-1 shadow-lg"
    >
      {bulk && (
        <div className="border-b border-neutral-200 px-3 py-1.5 text-xs font-semibold text-primary-700">
          {t("selectedCount", { count: selectedCount })}
        </div>
      )}

      {hasSelection && (
        <button type="button" role="menuitem" className={itemClass} onClick={run(onCopy)}>
          <CopyIcon />
          <span className="flex-1">{t("copy")}</span>
          <span className="text-xs text-muted">Ctrl+C</span>
        </button>
      )}

      <button
        type="button"
        role="menuitem"
        disabled={!canPaste}
        className={itemClass}
        onClick={run(onPaste)}
      >
        <PasteIcon />
        <span className="flex-1">{t("paste")}</span>
        <span className="text-xs text-muted">Ctrl+V</span>
      </button>

      {hasSelection && (
        <button
          type="button"
          role="menuitem"
          disabled={!canDuplicate}
          className={itemClass}
          onClick={run(onDuplicate)}
        >
          <span className="grid size-4 place-items-center [&>svg]:size-4">
            <DuplicateIcon />
          </span>
          <span className="flex-1">
            {bulk ? t("duplicateMany", { count: selectedCount }) : t("duplicate")}
          </span>
        </button>
      )}

      {hasSelection && (
        <>
          <div role="separator" className="my-1 border-t border-neutral-200" />
          <button
            type="button"
            role="menuitem"
            disabled={!canMoveUp}
            className={itemClass}
            onClick={run(onMoveUp)}
          >
            <span className="grid size-4 place-items-center [&>svg]:size-4">
              <ArrowUpIcon />
            </span>
            <span className="flex-1">{t("moveUp")}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={!canMoveDown}
            className={itemClass}
            onClick={run(onMoveDown)}
          >
            <span className="grid size-4 place-items-center [&>svg]:size-4">
              <ArrowDownIcon />
            </span>
            <span className="flex-1">{t("moveDown")}</span>
          </button>
        </>
      )}

      {hasTargetSlide && !bulk && (
        <button
          type="button"
          role="menuitem"
          className={itemClass}
          onClick={run(onInsertBlankAfter)}
        >
          <PlusSmallIcon />
          <span className="flex-1">{t("insertAfter")}</span>
        </button>
      )}

      {totalSlides > 1 && selectedCount < totalSlides && (
        <button type="button" role="menuitem" className={itemClass} onClick={run(onSelectAll)}>
          <SelectAllIcon />
          <span className="flex-1">{t("selectAll")}</span>
        </button>
      )}

      {hasSelection && (
        <>
          <div role="separator" className="my-1 border-t border-neutral-200" />
          <button
            type="button"
            role="menuitem"
            className={cn(itemClass, "text-error-700 hover:bg-error-50 focus-visible:bg-error-50")}
            onClick={run(onRemove)}
          >
            <span className="grid size-4 place-items-center [&>svg]:size-4">
              <TrashIcon />
            </span>
            <span className="flex-1">
              {bulk ? t("removeMany", { count: selectedCount }) : t("remove")}
            </span>
          </button>
        </>
      )}
    </div>
  );
}

const iconStroke = {
  width: 16,
  height: 16,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.9,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true as const,
};

function CopyIcon() {
  return (
    <svg {...iconStroke}>
      <rect x="9" y="9" width="13" height="13" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

function PasteIcon() {
  return (
    <svg {...iconStroke}>
      <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
      <rect x="8" y="2" width="8" height="4" rx="1" />
    </svg>
  );
}

function PlusSmallIcon() {
  return (
    <svg {...iconStroke}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

function SelectAllIcon() {
  return (
    <svg {...iconStroke}>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </svg>
  );
}
