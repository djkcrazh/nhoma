"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { searchPigOptionsAction } from "@/server/actions";
import { Sex } from "@/lib/domain/types";
import { Icon } from "@/components/ui/NhomaIcons";
import { createLatestGuard } from "@/lib/ui/latest";
import { isPickerExpanded, pickerListState } from "@/lib/ui/picker-state";

interface Option {
  id: string;
  tagId: string;
  name: string | null;
  breed: string;
}

/** What a picker holds: the pig's id, its optional name and its tag (or name, when it has no tag). */
export interface PickedPig {
  id: string;
  tagId: string;
  name?: string | null;
}

const toPicked = (o: Option): PickedPig => ({ id: o.id, tagId: o.tagId, name: o.name });

/**
 * Async autocomplete for selecting a pig (parent, sow, boar). Pigs are shown and
 * searched by their name (often A100-style, but any text); the tag is shown beside it when it
 * differs. Only existing pigs can be picked, so a parent is always a valid pig.
 *
 * Keyboard: Up/Down move, Enter picks (and NEVER submits the form around it), Escape closes just
 * the list (the dialog stays; see Modal), Tab or clicking away closes the list. An answer to an
 * older query is ignored. `forParent` also offers dead and sold pigs (a mother or father stays a
 * parent after it has left the herd); leave it off for a crossing, which needs a living pig.
 * `onDraftChange` reports the text typed but not picked, so a form can
 * refuse to save while a half-typed parent is sitting in the box.
 */
export function PigPicker({
  label,
  sex,
  value,
  onChange,
  placeholder,
  excludeId,
  onDraftChange,
  forParent,
}: {
  label: string;
  sex?: Sex;
  value: PickedPig | null;
  onChange: (v: PickedPig | null) => void;
  placeholder?: string;
  excludeId?: string;
  onDraftChange?: (draft: string) => void;
  /** Search for a pig to name as a parent: dead and sold pigs are offered too. */
  forParent?: boolean;
}) {
  const uid = useId();
  const inputId = `${uid}-input`;
  const listId = `${uid}-list`;
  const optionId = (i: number) => `${uid}-opt-${i}`;

  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<Option[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const guard = useRef(createLatestGuard());

  // One rule for the list and for aria-expanded (see lib/ui/picker-state): an open picker with no
  // matches still shows a "No matches" row and counts as expanded, so Escape closes only the list.
  const listState = pickerListState({ open, hasValue: !!value, loading, optionCount: options.length });
  const expanded = isPickerExpanded(listState);
  const listVisible = listState === "options";

  const search = useCallback(
    (q: string) => {
      if (timer.current) clearTimeout(timer.current);
      const token = guard.current.next();
      setLoading(true);
      timer.current = setTimeout(async () => {
        const res = await searchPigOptionsAction(q.trim(), sex, { forParent });
        if (!guard.current.isLatest(token)) return; // an older query answering late
        setLoading(false);
        if (res.ok) {
          setOptions((res.data as Option[]).filter((o) => o.id !== excludeId));
          setHighlight(0);
        }
      }, 150);
    },
    [sex, excludeId, forParent],
  );

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClick);
    const g = guard.current;
    return () => {
      document.removeEventListener("mousedown", onClick);
      if (timer.current) clearTimeout(timer.current);
      g.invalidate();
    };
  }, []);

  function close() {
    guard.current.invalidate();
    if (timer.current) clearTimeout(timer.current);
    setLoading(false);
    setOpen(false);
  }

  function pick(o: Option) {
    close();
    setQuery("");
    onDraftChange?.("");
    onChange(toPicked(o));
  }

  function onInputChange(raw: string) {
    const next = raw.toUpperCase();
    setQuery(next);
    onDraftChange?.(next.trim());
    if (!next.trim()) {
      // Cleared: nothing to look up, hide the list, ignore anything still in flight.
      close();
      setOptions([]);
      return;
    }
    setOpen(true);
    search(next);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return; // an IME is choosing characters
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        search(query);
      } else setHighlight((h) => Math.min(h + 1, Math.max(options.length - 1, 0)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (e.key === "Enter") {
      const o = listVisible ? options[highlight] : undefined;
      if (o) {
        e.preventDefault();
        e.stopPropagation();
        pick(o);
      } else if (query.trim()) {
        // Text typed, nothing chosen yet: never let this Enter save the form without a parent.
        e.preventDefault();
        e.stopPropagation();
      }
    } else if (e.key === "Escape" && expanded) {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "Tab") {
      close();
    }
  }

  return (
    <div
      ref={boxRef}
      className="relative"
      onBlur={(e) => {
        // Focus left the whole picker (Tab, or a click elsewhere): close the list.
        if (!boxRef.current?.contains(e.relatedTarget as Node | null)) close();
      }}
    >
      <label className="field-label" htmlFor={value ? undefined : inputId} id={`${uid}-label`}>
        {label}
      </label>
      {value ? (
        <div
          className="flex min-h-10 items-center gap-2 rounded-[10px] border border-rule-strong bg-raised px-3 py-1.5"
          role="group"
          aria-labelledby={`${uid}-label`}
        >
          <span className="ear-tag">{value.name ?? value.tagId}</span>
          {value.name && value.tagId !== value.name && (
            <span className="min-w-0 truncate font-tag text-[11px] text-ink-faint">{value.tagId}</span>
          )}
          <button
            type="button"
            className="ml-auto text-ink-faint hover:text-overdue"
            onClick={() => onChange(null)}
            aria-label={`Clear ${label}`}
          >
            <Icon.Close size={13} />
          </button>
        </div>
      ) : (
        <input
          id={inputId}
          className="input"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={listId}
          aria-activedescendant={listVisible ? optionId(highlight) : undefined}
          autoComplete="off"
          placeholder={placeholder ?? "Type a name, e.g. A100…"}
          value={query}
          onChange={(e) => onInputChange(e.target.value)}
          onFocus={() => {
            setOpen(true);
            search(query);
          }}
          onKeyDown={onKeyDown}
        />
      )}
      {expanded && (
        <div
          id={listId}
          role="listbox"
          aria-label={label}
          className="card absolute left-0 right-0 top-full z-50 mt-1.5 max-h-52 overflow-y-auto overflow-x-hidden p-1"
          style={{ boxShadow: "var(--shadow-lg)" }}
          // Keep focus in the input while the pointer is on the list, so the blur rule above
          // does not close it before the click lands.
          onMouseDown={(e) => e.preventDefault()}
        >
          {listState === "searching" && (
            <div role="option" aria-disabled="true" aria-selected="false" className="px-2.5 py-1.5 text-sm text-ink-faint">
              Searching…
            </div>
          )}
          {listState === "empty" && (
            <div role="option" aria-disabled="true" aria-selected="false" className="px-2.5 py-1.5 text-sm text-ink-faint">
              No matches
            </div>
          )}
          {options.map((o, i) => (
            <div
              key={o.id}
              id={optionId(i)}
              role="option"
              aria-selected={i === highlight}
              className={`flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm ${i === highlight ? "bg-sunken" : ""}`}
              onMouseEnter={() => setHighlight(i)}
              onClick={() => pick(o)}
            >
              {/* The name is the identifier and never shrinks; tag and breed are secondary and
                  ellipsize so a narrow column can't overflow the panel. */}
              <span className="ear-tag shrink-0">{o.name ?? o.tagId}</span>
              <span className="min-w-0 truncate text-xs text-ink-soft">
                {o.name && o.tagId !== o.name ? `${o.tagId} · ` : ""}
                {o.breed}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
