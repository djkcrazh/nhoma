"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Modal } from "@/components/ui/Modal";
import { PigPicker, type PickedPig } from "./PigPicker";
import { composeTag, isValidName, leadingNameOfTag } from "@/lib/domain/names";
import { Icon } from "@/components/ui/NhomaIcons";
import { useQuickAddStore } from "@/stores/quickAdd";
import {
  checkNameAction,
  checkTagAction,
  createPigAction,
  getPigNamesAction,
  listBreedsAction,
  suggestNameAction,
} from "@/server/actions";

const DOB_SHORTCUTS = [
  { label: "Today", days: 0 },
  { label: "Yesterday", days: 1 },
  { label: "1 wk ago", days: 7 },
  { label: "1 mo ago", days: 30 },
];

function isoDaysAgo(days: number) {
  const d = new Date(Date.now() - days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

export function QuickAddModal() {
  const router = useRouter();
  const { isOpen, defaults, close, setDefaults } = useQuickAddStore();

  // The name and the tag are PRE-FILLED but always editable.
  //   name = what the person typed, else the next free name the server suggested
  //   tag  = what the person typed, else the recommendation built from the name and the parents
  // Because both are derived while "not typed", changing the parents or the name
  // re-recommends the tag by itself, in any order, until the person types their own tag.
  const [suggestedName, setSuggestedName] = useState("");
  const [nameOverride, setNameOverride] = useState<string | null>(null);
  const [nameStatus, setNameStatus] = useState<"idle" | "checking" | "ok" | "taken" | "invalid">("idle");
  const [tagOverride, setTagOverride] = useState<string | null>(null);
  const [tagStatus, setTagStatus] = useState<"idle" | "checking" | "ok" | "taken">("idle");
  const [breed, setBreed] = useState("");
  const [breeds, setBreeds] = useState<string[]>([]);
  const [sex, setSex] = useState<"MALE" | "FEMALE" | null>(null);
  const [dob, setDob] = useState(isoDaysAgo(0));
  const [weight, setWeight] = useState("");
  const [mother, setMother] = useState<PickedPig | null>(null);
  const [father, setFather] = useState<PickedPig | null>(null);
  const [castrated, setCastrated] = useState(false);
  const [notes, setNotes] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [addedCount, setAddedCount] = useState(0);

  const nameRef = useRef<HTMLInputElement>(null);
  const tagCheckTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nameCheckTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const name = nameOverride ?? suggestedName;
  const tagId = tagOverride ?? composeTag(name, father?.name, mother?.name);

  const initialize = useCallback(async () => {
    setBreed(defaults.breed ?? "");
    setDob(defaults.dateOfBirth ?? isoDaysAgo(0));
    setMother(defaults.motherId ? { id: defaults.motherId, tagId: defaults.motherTag ?? "" } : null);
    setFather(defaults.fatherId ? { id: defaults.fatherId, tagId: defaults.fatherTag ?? "" } : null);
    setNameOverride(null);
    setTagOverride(null);
    setNameStatus("ok");
    setTagStatus("idle");
    setSex(null);
    setWeight("");
    setCastrated(false);
    setNotes("");
    setErrors({});
    const parentIds = [defaults.motherId, defaults.fatherId].filter((x): x is string => !!x);
    const [nameRes, breedRes, parentRes] = await Promise.all([
      suggestNameAction(),
      listBreedsAction(),
      parentIds.length ? getPigNamesAction(parentIds) : Promise.resolve(null),
    ]);
    if (nameRes.ok) setSuggestedName(nameRes.data);
    if (breedRes.ok) setBreeds(breedRes.data);
    // Pre-filled parents (e.g. from a farrowing) need their 4-character names for the tag.
    if (parentRes?.ok) {
      const byId = new Map(parentRes.data.map((p) => [p.id, p]));
      const m = defaults.motherId ? byId.get(defaults.motherId) : undefined;
      const f = defaults.fatherId ? byId.get(defaults.fatherId) : undefined;
      if (m) setMother({ id: m.id, tagId: m.tagId, name: m.name });
      if (f) setFather({ id: f.id, tagId: f.tagId, name: f.name });
    }
    setTimeout(() => nameRef.current?.select(), 60);
  }, [defaults]);

  useEffect(() => {
    if (!isOpen) return;
    // Deferred so opening the modal doesn't cascade a synchronous re-render
    const t = setTimeout(() => {
      setAddedCount(0);
      initialize();
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // Typing a name: check the format straight away, then whether it is still free.
  function onNameChange(value: string) {
    const next = value.toUpperCase().replace(/\s/g, "");
    setNameOverride(next);
    if (nameCheckTimer.current) clearTimeout(nameCheckTimer.current);
    if (!next) return setNameStatus("idle");
    if (!isValidName(next)) return setNameStatus("invalid");
    if (next === suggestedName) return setNameStatus("ok");
    setNameStatus("checking");
    nameCheckTimer.current = setTimeout(async () => {
      const res = await checkNameAction(next);
      if (res.ok) setNameStatus(res.data.available ? "ok" : "taken");
    }, 250);
  }

  function resetName() {
    if (nameCheckTimer.current) clearTimeout(nameCheckTimer.current);
    setNameOverride(null);
    setNameStatus("ok");
  }

  // Typing a tag: live duplicate detection, debounced from the input handler.
  function onTagChange(value: string) {
    const next = value.toUpperCase();
    setTagOverride(next);
    if (tagCheckTimer.current) clearTimeout(tagCheckTimer.current);
    if (!next.trim()) {
      setTagStatus("idle");
      return;
    }
    setTagStatus("checking");
    tagCheckTimer.current = setTimeout(async () => {
      const res = await checkTagAction(next.trim());
      if (res.ok) setTagStatus(res.data.available ? "ok" : "taken");
    }, 250);
  }

  function resetTag() {
    if (tagCheckTimer.current) clearTimeout(tagCheckTimer.current);
    setTagOverride(null);
    setTagStatus("idle");
  }

  async function submit(addAnother: boolean) {
    const errs: Record<string, string> = {};
    if (!name) errs.name = "Required";
    else if (!isValidName(name)) errs.name = "One letter (not I, O or X) and three digits, like A100";
    else if (nameStatus === "taken") errs.name = "This name is already used";
    if (!tagId.trim()) errs.tagId = "Required";
    else if (tagStatus === "taken") errs.tagId = "This tag ID already exists";
    else if (isValidName(name) && leadingNameOfTag(tagId) && leadingNameOfTag(tagId) !== name)
      errs.tagId = `A tag that starts with a name must start with this pig's name (${name})`;
    if (!breed.trim()) errs.breed = "Required";
    if (!sex) errs.sex = "Choose a sex";
    if (!dob) errs.dob = "Required";
    else if (new Date(dob) > new Date()) errs.dob = "Cannot be in the future";
    if (weight && (isNaN(Number(weight)) || Number(weight) <= 0)) errs.weight = "Must be a positive number";
    setErrors(errs);
    if (Object.keys(errs).length) return;

    setBusy(true);
    const res = await createPigAction({
      name,
      tagId: tagId.trim(),
      breed: breed.trim(),
      sex,
      dateOfBirth: dob,
      motherId: mother?.id ?? null,
      fatherId: father?.id ?? null,
      weightKg: weight ? Number(weight) : null,
      castrated: sex === "MALE" ? castrated : null,
      notes: notes || undefined,
    });
    setBusy(false);

    if (!res.ok) {
      toast.error(res.error);
      if (res.code === "DUPLICATE_TAG_ID") setTagStatus("taken");
      if (res.code === "NAME_TAKEN") {
        // Someone else took the previewed name while this form was open. Offer the next free
        // one; an untouched name (and the tag built from it) updates by itself.
        const next = await suggestNameAction();
        if (next.ok) setSuggestedName(next.data);
        if (nameOverride !== null) setNameStatus("taken");
        else toast.message("That name was just taken, so the form now shows the next free name.");
      }
      return;
    }

    toast.success(`Added ${res.data.tagId}`, {
      action: { label: "View", onClick: () => router.push(`/pigs/${res.data.tagId}`) },
    });
    router.refresh();

    if (addAnother) {
      // Sticky defaults: keep breed / DOB / parents for fast litter entry
      setDefaults({
        breed: breed.trim(),
        dateOfBirth: dob,
        motherId: mother?.id,
        motherTag: mother?.tagId,
        fatherId: father?.id,
        fatherTag: father?.tagId,
      });
      setAddedCount((c) => c + 1);
      setSex(null);
      setWeight("");
      setCastrated(false);
      setNotes("");
      setErrors({});
      // Next pig: back to the pre-filled name (the next free one) and the recommended tag.
      setNameOverride(null);
      setNameStatus("ok");
      setTagOverride(null);
      setTagStatus("idle");
      const nameRes = await suggestNameAction();
      if (nameRes.ok) setSuggestedName(nameRes.data);
      setTimeout(() => nameRef.current?.select(), 60);
    } else {
      close();
    }
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      submit(true);
    } else if (e.key === "Enter" && (e.target as HTMLElement).tagName !== "TEXTAREA") {
      e.preventDefault();
      submit(false);
    }
  }

  return (
    <Modal
      open={isOpen}
      onOpenChange={(o) => !o && close()}
      title="Add pig"
      subtitle={
        addedCount > 0
          ? `${addedCount} added this session — breed, birth date and parents are kept`
          : "Enter ↵ saves · ⌘↵ saves & adds another"
      }
    >
      <div className="space-y-4" onKeyDown={onKeyDown}>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="field-label" htmlFor="qa-name">Name</label>
            <div className="relative">
              <input
                id="qa-name"
                ref={nameRef}
                className={`input font-tag ${errors.name || nameStatus === "invalid" || nameStatus === "taken" ? "input-error" : ""}`}
                value={name}
                maxLength={4}
                onChange={(e) => onNameChange(e.target.value)}
                autoComplete="off"
                aria-describedby="qa-name-help"
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs">
                {nameStatus === "checking" && <span className="text-ink-faint">…</span>}
                {nameStatus === "ok" && name && <Icon.Check className="text-ok" size={13} />}
                {nameStatus === "taken" && <span className="text-overdue">taken</span>}
              </span>
            </div>
            {errors.name ? (
              <p className="field-error">{errors.name}</p>
            ) : nameStatus === "invalid" ? (
              <p className="field-error">One letter (not I, O or X) and three digits, like A100</p>
            ) : (
              <p id="qa-name-help" className="mt-1 text-[11px] text-ink-faint">
                {nameOverride === null ? "Next free name. Edit it to choose another." : (
                  <>
                    Custom name.{" "}
                    <button type="button" className="underline hover:text-ink" onClick={resetName}>
                      Use {suggestedName}
                    </button>
                  </>
                )}
              </p>
            )}
          </div>
          <div>
            <label className="field-label" htmlFor="qa-breed">Breed</label>
            <select
              id="qa-breed"
              className={`select ${errors.breed ? "input-error" : ""}`}
              value={breed}
              onChange={(e) => setBreed(e.target.value)}
            >
              <option value="">Select breed…</option>
              {breeds.map((b) => (
                <option key={b} value={b}>{b}</option>
              ))}
            </select>
            {errors.breed && <p className="field-error">{errors.breed}</p>}
          </div>
        </div>

        <div>
          <label className="field-label" htmlFor="qa-tag">Tag ID</label>
          <div className="relative">
            <input
              id="qa-tag"
              className={`input font-tag ${errors.tagId ? "input-error" : ""}`}
              value={tagId}
              maxLength={128}
              onChange={(e) => onTagChange(e.target.value)}
              autoComplete="off"
              aria-describedby="qa-tag-help"
            />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs">
              {tagStatus === "checking" && <span className="text-ink-faint">…</span>}
              {(tagStatus === "ok" || (tagOverride === null && tagId)) && <Icon.Check className="text-ok" size={13} />}
              {tagStatus === "taken" && <span className="text-overdue">taken</span>}
            </span>
          </div>
          {errors.tagId ? (
            <p className="field-error">{errors.tagId}</p>
          ) : (
            <p id="qa-tag-help" className="mt-1 text-[11px] text-ink-faint">
              {tagOverride === null ? (
                "Filled in from the name and the parents (name-sire-dam). Edit it if you need to."
              ) : (
                <>
                  Custom tag.{" "}
                  <button type="button" className="underline hover:text-ink" onClick={resetTag}>
                    Use {composeTag(name, father?.name, mother?.name)}
                  </button>
                </>
              )}
            </p>
          )}
        </div>


        <div>
          <span className="field-label">Sex</span>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Sex">
            {(["FEMALE", "MALE"] as const).map((s) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={sex === s}
                onClick={() => setSex(s)}
                className={`btn ${sex === s ? "btn-primary" : "btn-secondary"} justify-center text-base`}
              >
                {s === "FEMALE" ? "♀ Female" : "♂ Male"}
              </button>
            ))}
          </div>
          {errors.sex && <p className="field-error">{errors.sex}</p>}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="field-label" htmlFor="qa-dob">Date of birth</label>
            <input
              id="qa-dob"
              type="date"
              className={`input font-tag ${errors.dob ? "input-error" : ""}`}
              value={dob}
              max={isoDaysAgo(0)}
              onChange={(e) => setDob(e.target.value)}
            />
            <div className="mt-1.5 flex flex-wrap gap-1">
              {DOB_SHORTCUTS.map((s) => (
                <button
                  key={s.label}
                  type="button"
                  className={`rounded-full border px-2 py-0.5 font-tag text-[10.5px] transition-colors ${
                    dob === isoDaysAgo(s.days)
                      ? "border-accent bg-accent-soft text-accent"
                      : "border-rule-strong text-ink-faint hover:text-ink"
                  }`}
                  onClick={() => setDob(isoDaysAgo(s.days))}
                >
                  {s.label}
                </button>
              ))}
            </div>
            {errors.dob && <p className="field-error">{errors.dob}</p>}
          </div>
          <div>
            <label className="field-label" htmlFor="qa-weight">Weight (kg) — optional</label>
            <input
              id="qa-weight"
              className={`input font-tag ${errors.weight ? "input-error" : ""}`}
              inputMode="decimal"
              placeholder="e.g. 12.5"
              value={weight}
              onChange={(e) => setWeight(e.target.value)}
            />
            {errors.weight && <p className="field-error">{errors.weight}</p>}
            {sex === "MALE" && (
              <label className="mt-2.5 flex items-center gap-2 text-sm text-ink-soft">
                <input
                  type="checkbox"
                  className="checkbox"
                  checked={castrated}
                  onChange={(e) => setCastrated(e.target.checked)}
                />
                Castrated
              </label>
            )}
          </div>
        </div>

        {/* Stacked on phones: a half-width column is too narrow for the
            autocomplete panel to show tag + breed without truncating. */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <PigPicker label="Mother — optional" sex="FEMALE" value={mother} onChange={setMother} />
          <PigPicker label="Father — optional" sex="MALE" value={father} onChange={setFather} />
        </div>

        <div>
          <label className="field-label" htmlFor="qa-notes">Note — optional</label>
          <textarea
            id="qa-notes"
            className="input min-h-16 resize-y"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Anything worth remembering about this pig"
          />
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-dashed border-rule pt-4">
          <button type="button" className="btn btn-ghost" onClick={close} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => submit(true)}
            disabled={busy}
            title="⌘⏎"
          >
            {busy ? "Saving…" : "Save & add another"}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => submit(false)}
            disabled={busy}
            title="⏎"
          >
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
