"use client";

import { useEffect, useRef, useState } from "react";
import { searchPigOptionsAction } from "@/server/actions";
import { Sex } from "@/lib/domain/types";
import { Icon } from "@/components/ui/NhomaIcons";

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
 */
export function PigPicker({
  label,
  sex,
  value,
  onChange,
  placeholder,
  excludeId,
}: {
  label: string;
  sex?: Sex;
  value: PickedPig | null;
  onChange: (v: PickedPig | null) => void;
  placeholder?: string;
  excludeId?: string;
}) {
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<Option[]>([]);
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (!open) return;
    timer.current = setTimeout(async () => {
      const res = await searchPigOptionsAction(query.trim(), sex);
      if (res.ok) {
        setOptions((res.data as Option[]).filter((o) => o.id !== excludeId));
        setHighlight(0);
      }
    }, 150);
  }, [query, open, sex, excludeId]);

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  return (
    <div ref={boxRef} className="relative">
      <label className="field-label">{label}</label>
      {value ? (
        <div className="flex min-h-10 items-center gap-2 rounded-[10px] border border-rule-strong bg-raised px-3 py-1.5">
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
          className="input"
          placeholder={placeholder ?? "Type a name, e.g. A100…"}
          value={query}
          onChange={(e) => setQuery(e.target.value.toUpperCase())}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (!open || options.length === 0) return;
            if (e.key === "ArrowDown") { e.preventDefault(); setHighlight((h) => Math.min(h + 1, options.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setHighlight((h) => Math.max(h - 1, 0)); }
            else if (e.key === "Enter") {
              e.preventDefault();
              const o = options[highlight];
              if (o) { onChange(toPicked(o)); setQuery(""); setOpen(false); }
            } else if (e.key === "Escape") setOpen(false);
          }}
        />
      )}
      {open && !value && options.length > 0 && (
        <div
          className="card absolute left-0 right-0 top-full z-50 mt-1.5 max-h-52 overflow-y-auto overflow-x-hidden p-1"
          style={{ boxShadow: "var(--shadow-lg)" }}
        >
          {options.map((o, i) => (
            <button
              key={o.id}
              type="button"
              className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm ${i === highlight ? "bg-sunken" : ""}`}
              onMouseEnter={() => setHighlight(i)}
              onClick={() => { onChange(toPicked(o)); setQuery(""); setOpen(false); }}
            >
              {/* The name is the identifier and never shrinks; tag and breed are secondary and
                  ellipsize so a narrow column can't overflow the panel. */}
              <span className="ear-tag shrink-0">{o.name ?? o.tagId}</span>
              <span className="min-w-0 truncate text-xs text-ink-soft">
                {o.name && o.tagId !== o.name ? `${o.tagId} · ` : ""}
                {o.breed}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
