"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Modal } from "@/components/ui/Modal";
import { Icon } from "@/components/ui/NhomaIcons";
import { getPigLineageAction } from "@/server/actions";
import type { getPigLineage } from "@/server/services/pig.service";

type Lineage = NonNullable<Awaited<ReturnType<typeof getPigLineage>>>;
type LineageNode = Lineage["self"];

export function PigFamilyTreeModal({
  open,
  onOpenChange,
  tagId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tagId: string;
}) {
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Family tree" subtitle={undefined}>
      {/* Keyed by the pig: opening the tree for another pig starts a fresh walk, so nothing
          needs resetting in an effect. */}
      <TreeWalker key={tagId} tagId={tagId} />
    </Modal>
  );
}

type Loaded = { tag: string; lineage: Lineage | null; error: string | null };

function TreeWalker({ tagId }: { tagId: string }) {
  // The pigs visited, the pig on screen last. Back pops one. It changes only in click handlers.
  const [trail, setTrail] = useState<string[]>([tagId]);
  const current = trail[trail.length - 1];
  // The newest answer and the tag it was for. "Loading" is DERIVED (the answer is not for the
  // tag on screen yet), so no state is set synchronously inside the effect.
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    let stale = false; // a fast second click makes this request's answer obsolete
    getPigLineageAction(current)
      .then((res) => {
        if (stale) return;
        if (!res.ok) setLoaded({ tag: current, lineage: null, error: res.error });
        else if (!res.data) setLoaded({ tag: current, lineage: null, error: "Pig not found." });
        else setLoaded({ tag: current, lineage: res.data, error: null });
      })
      .catch(() => {
        if (!stale) setLoaded({ tag: current, lineage: null, error: "Could not load the family tree. Try again." });
      });
    return () => {
      stale = true;
    };
  }, [current]);

  const loading = loaded?.tag !== current;
  const error = loaded?.tag === current ? loaded.error : null;
  // Keep showing the previous tree (dimmed) while the next one loads, unless it failed.
  const lineage = loaded?.lineage ?? null;

  function goTo(node: LineageNode | null) {
    if (!node || node.removed || loading) return;
    setTrail((t) => [...t, node.tagId]);
  }

  function goBack() {
    setTrail((t) => (t.length > 1 ? t.slice(0, -1) : t));
  }
  const history = trail.slice(0, -1);

  const siblings = lineage?.siblings ?? [];
  const offspring = lineage?.offspring ?? [];
  const siblingCount = lineage?.siblingCount ?? siblings.length;
  const offspringCount = lineage?.offspringCount ?? offspring.length;

  return (
      <div className="flex min-h-[340px] flex-col">
        {lineage && (
          <p className="mb-2 text-sm text-ink-soft">
            {lineage.self.tagId} · {lineage.self.breed}
          </p>
        )}
        <div className="mb-3 flex items-center justify-between">
          <button
            className="btn btn-ghost btn-sm"
            onClick={goBack}
            disabled={history.length === 0}
          >
            <Icon.ChevronDown className="rotate-90" size={14} /> Back
          </button>
          {lineage && (
            <Link href={`/pigs/${encodeURIComponent(lineage.self.tagId)}`} className="btn btn-secondary btn-sm">
              View full profile
            </Link>
          )}
        </div>

        {error && <p className="rounded-lg bg-sunken px-4 py-3 text-sm text-overdue">{error}</p>}

        {lineage && !error && (
          <div key={lineage.self.id} className={`flex-1 space-y-1 ${loading ? "opacity-50" : "tree-snap"}`}>
            <div className="text-center text-[11px] font-semibold uppercase tracking-widest text-ink-faint">
              Parents
            </div>
            <div className="tree-row justify-center">
              <TreeNode node={lineage.mother} fallbackLabel="Mother" onSelect={goTo} />
              <TreeNode node={lineage.father} fallbackLabel="Father" onSelect={goTo} />
            </div>

            <Connector />

            {/* This generation: self anchored on the left, siblings scroll alongside it */}
            <div className="flex items-start">
              <div className="tree-node-col">
                <TreeNode node={lineage.self} isSelf />
              </div>
              {siblings.length > 0 && (
                <>
                  <div className="tree-node-col__divider" aria-hidden />
                  <div className="tree-row tree-row--inline">
                    {siblings.map((s) => (
                      <TreeNode key={s.id} node={s} onSelect={goTo} />
                    ))}
                    {siblingCount > siblings.length && <MoreNode count={siblingCount - siblings.length} />}
                  </div>
                </>
              )}
            </div>

            {/* Children stem directly below self, never below the siblings */}
            {offspring.length > 0 && (
              <>
                <div className="tree-node-col">
                  <Connector />
                  <div className="mt-1 text-[10px] font-semibold uppercase tracking-widest text-ink-faint">
                    Children ({offspringCount})
                  </div>
                </div>
                <div className="tree-row">
                  {offspring.map((c) => (
                    <TreeNode key={c.id} node={c} onSelect={goTo} />
                  ))}
                  {offspringCount > offspring.length && <MoreNode count={offspringCount - offspring.length} />}
                </div>
              </>
            )}
          </div>
        )}

        {!lineage && !error && (
          <div className="flex flex-1 items-center justify-center">
            <div className="skeleton h-12 w-40" />
          </div>
        )}
      </div>
  );
}

function Connector() {
  return <div className="mx-auto h-5 w-px bg-[var(--rule-strong)]" aria-hidden />;
}

function MoreNode({ count }: { count: number }) {
  return (
    <div className="tree-node">
      <div className="flex flex-col items-center gap-1.5">
        <div className="tree-node__ring font-tag text-sm font-semibold text-ink-faint">+{count}</div>
        <span className="text-center text-[10px] leading-tight text-ink-faint">more</span>
      </div>
    </div>
  );
}

function TreeNode({
  node,
  fallbackLabel,
  isSelf,
  onSelect,
}: {
  node: LineageNode | null;
  fallbackLabel?: string;
  isSelf?: boolean;
  onSelect?: (node: LineageNode | null) => void;
}) {
  if (!node) {
    return (
      <div className="tree-node tree-node--empty">
        <div className="flex flex-col items-center gap-1.5">
          <div className="tree-node__ring">
            <Icon.Pigs size={20} />
          </div>
          <span className="text-center text-[10px] leading-tight text-ink-faint">{fallbackLabel ?? "Unknown"}</span>
        </div>
      </div>
    );
  }

  const sexSymbol = node.sex === "FEMALE" ? "♀" : "♂";
  const clickable = !isSelf && !node.removed && !!onSelect;

  const body = (
    <>
      <div className="tree-node__ring">
        <Icon.Pigs size={22} />
        <span
          className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-bold"
          style={{ background: "var(--ground-raised)", border: "1px solid var(--rule-strong)" }}
        >
          {sexSymbol}
        </span>
      </div>
      <span className="font-tag text-center text-[11px] font-semibold leading-tight">{node.tagId}</span>
      <span className="text-center text-[10px] leading-tight text-ink-faint">{node.ageLabel}</span>
    </>
  );

  return (
    <div className={`tree-node ${isSelf ? "tree-node--self" : ""}`}>
      {clickable ? (
        <button
          type="button"
          className="tree-node__btn"
          onClick={() => onSelect?.(node)}
          aria-label={`View ${node.tagId}'s family tree`}
        >
          <div className="relative flex flex-col items-center gap-1.5">{body}</div>
        </button>
      ) : (
        <div className="relative flex flex-col items-center gap-1.5">{body}</div>
      )}
    </div>
  );
}
