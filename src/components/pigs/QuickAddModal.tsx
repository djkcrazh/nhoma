"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Modal } from "@/components/ui/Modal";
import { PigPicker, type PickedPig } from "./PigPicker";
import { composeTag, MAX_NAME_LENGTH, MAX_TAG_LENGTH } from "@/lib/domain/names";
import { localDateInputValue } from "@/lib/domain/dates";
import { formatLitterNumber } from "@/lib/domain/litter";
import { Icon } from "@/components/ui/NhomaIcons";
import { useQuickAddStore } from "@/stores/quickAdd";
import {
  checkNameAction,
  checkTagAction,
  createPigAction,
  getPigNamesAction,
  listBreedsAction,
  restorePigAction,
  suggestNameAction,
} from "@/server/actions";
import { createLatestGuard } from "@/lib/ui/latest";
import { enterDecision } from "@/lib/ui/keyboard";
import { parseOptionalWeight } from "@/lib/ui/weight-input";
import { isRemovedClash, removedPigIdOf } from "@/lib/ui/action-result";
import { litterSlots } from "@/lib/ui/litter-slots";

const DOB_SHORTCUTS = [
  { label: "Today", days: 0 },
  { label: "Yesterday", days: 1 },
  { label: "1 wk ago", days: 7 },
  { label: "1 mo ago", days: 30 },
];

/** A day on the farmer's own calendar, N days back, as YYYY-MM-DD. */
function localDaysAgo(days: number) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return localDateInputValue(d);
}

type Status = "idle" | "checking" | "ok" | "taken";

/** A name or tag that belongs to a REMOVED pig. The message is the server's, shown as is. */
interface RemovedClash {
  message: string;
  removedPigId: string | null;
}

export function QuickAddModal() {
  const router = useRouter();
  const { isOpen, defaults, close, viewerIsAdmin: isAdmin } = useQuickAddStore();

  // The name and the tag are PRE-FILLED but always editable, and neither has to follow a scheme.
  //   name = what the person typed, else the next free A100-style name the server suggested
  //   tag  = what the person typed, else the recommendation built from the name and the parents
  // Because both are derived while "not typed", changing the parents or the name
  // re-recommends the tag by itself, in any order, until the person types their own tag.
  // The only hard rule is that two pigs cannot share a name.
  const [suggestedName, setSuggestedName] = useState("");
  const [nameOverride, setNameOverride] = useState<string | null>(null);
  const [nameStatus, setNameStatus] = useState<Status>("idle");
  const [nameClash, setNameClash] = useState<RemovedClash | null>(null);
  const [tagOverride, setTagOverride] = useState<string | null>(null);
  // The answer of the last tag check, with the tag it was for. The status shown is DERIVED from
  // it: an answer for an older tag is simply not the current one, so "taken" can never stick
  // after the composed tag changes.
  const [tagCheck, setTagCheck] = useState<{ tag: string; status: "ok" | "taken"; clash?: RemovedClash } | null>(null);
  const [breed, setBreed] = useState("");
  const [breeds, setBreeds] = useState<string[]>([]);
  const [sex, setSex] = useState<"MALE" | "FEMALE" | null>(null);
  const [dob, setDob] = useState("");
  const [today, setToday] = useState("");
  const [weight, setWeight] = useState("");
  const [mother, setMother] = useState<PickedPig | null>(null);
  const [father, setFather] = useState<PickedPig | null>(null);
  const [motherDraft, setMotherDraft] = useState("");
  const [fatherDraft, setFatherDraft] = useState("");
  const [castrated, setCastrated] = useState(false);
  const [notes, setNotes] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [addedCount, setAddedCount] = useState(0);

  const nameRef = useRef<HTMLInputElement>(null);
  const nameCheckTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = useRef(false); // a second Enter or click before the first answer comes back
  const nameGuard = useRef(createLatestGuard());
  const tagGuard = useRef(createLatestGuard());

  const inLitter = !!defaults.litterId;
  const slots = litterSlots(inLitter ? defaults.litterBornAlive : undefined, defaults.litterAdded, addedCount);

  const name = nameOverride ?? suggestedName;
  const recommendedTag = name.trim() ? composeTag(name.trim(), father?.name, mother?.name) : "";
  const tagId = tagOverride ?? recommendedTag;
  const tagTrim = tagId.trim();
  const tagStatus: Status = !tagTrim ? "idle" : tagCheck?.tag === tagTrim ? tagCheck.status : "checking";
  const tagClash = tagCheck?.tag === tagTrim ? (tagCheck.clash ?? null) : null;

  const initialize = useCallback(async () => {
    const day = localDateInputValue();
    setToday(day);
    setBreed(defaults.breed ?? "");
    setDob(defaults.dateOfBirth ?? day);
    setMother(defaults.motherId ? { id: defaults.motherId, tagId: defaults.motherTag ?? "" } : null);
    setFather(defaults.fatherId ? { id: defaults.fatherId, tagId: defaults.fatherTag ?? "" } : null);
    setMotherDraft("");
    setFatherDraft("");
    setSuggestedName(""); // never show the previous session's suggestion while the new one loads
    setNameOverride(null);
    setNameClash(null);
    setTagOverride(null);
    setTagCheck(null);
    setNameStatus("idle");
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
    if (nameRes.ok) {
      setSuggestedName(nameRes.data ?? "");
      setNameStatus(nameRes.data ? "ok" : "idle");
    }
    if (breedRes.ok) setBreeds(breedRes.data);
    // Pre-filled parents (e.g. from a farrowing) need their names for the recommended tag.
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

  // Is the CURRENT tag free? Checked whenever it changes, whether typed or recomposed from the
  // name and parents. Each check carries a token; an older answer is dropped.
  const checkedTag = tagCheck?.tag;
  useEffect(() => {
    if (!isOpen || !tagTrim || checkedTag === tagTrim) return;
    const guard = tagGuard.current;
    const token = guard.next();
    const t = setTimeout(async () => {
      const res = await checkTagAction(tagTrim);
      if (!guard.isLatest(token)) return;
      if (res.ok) setTagCheck({ tag: tagTrim, status: res.data.available ? "ok" : "taken" });
      else if (isRemovedClash(res))
        setTagCheck({ tag: tagTrim, status: "taken", clash: { message: res.error, removedPigId: removedPigIdOf(res) } });
    }, 250);
    return () => {
      clearTimeout(t);
      guard.invalidate();
    };
  }, [isOpen, tagTrim, checkedTag]);

  // Typing a name: nothing to validate except that nobody else has it.
  function onNameChange(value: string) {
    setNameOverride(value);
    setNameClash(null);
    setErrors((e) => ({ ...e, name: "" }));
    if (nameCheckTimer.current) clearTimeout(nameCheckTimer.current);
    const next = value.trim();
    const token = nameGuard.current.next();
    if (!next) return setNameStatus("idle");
    if (next === suggestedName) return setNameStatus("ok");
    setNameStatus("checking");
    nameCheckTimer.current = setTimeout(async () => {
      const res = await checkNameAction(next);
      if (!nameGuard.current.isLatest(token)) return; // the person has typed something else since
      if (res.ok) setNameStatus(res.data.available ? "ok" : "taken");
      else if (isRemovedClash(res)) {
        setNameStatus("taken");
        setNameClash({ message: res.error, removedPigId: removedPigIdOf(res) });
      }
    }, 250);
  }

  function resetName() {
    if (nameCheckTimer.current) clearTimeout(nameCheckTimer.current);
    nameGuard.current.invalidate();
    setNameOverride(null);
    setNameClash(null);
    setNameStatus(suggestedName ? "ok" : "idle");
    setErrors((e) => ({ ...e, name: "" }));
  }

  // Two pigs cannot share a name: warn and let the person type another. Nothing else is cleared.
  function warnDuplicateName() {
    setNameStatus("taken");
    setErrors((e) => ({ ...e, name: "Can't have two pigs with the same name" }));
    toast.warning("Can't have two pigs with the same name. Please enter a different name.");
    setTimeout(() => nameRef.current?.select(), 60);
  }

  function onTagChange(value: string) {
    setTagOverride(value.toUpperCase());
    setErrors((e) => ({ ...e, tagId: "" }));
  }

  function resetTag() {
    setTagOverride(null);
    setErrors((e) => ({ ...e, tagId: "" }));
  }

  // Admin only: bring the removed pig back. Its name or tag is then really taken, so the person
  // has to choose another.
  async function restoreRemoved(clash: RemovedClash, field: "name" | "tag") {
    if (!clash.removedPigId || restoring) return;
    setRestoring(true);
    try {
      const res = await restorePigAction(clash.removedPigId);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success("Pig restored. Choose another " + field + " for the new pig.");
      router.refresh();
      if (field === "name") {
        setNameClash(null);
        setNameStatus("taken");
        setErrors((e) => ({ ...e, name: "That name is now in use by the restored pig" }));
      } else {
        setTagCheck({ tag: tagTrim, status: "taken" });
        setErrors((e) => ({ ...e, tagId: "That tag is now in use by the restored pig" }));
      }
    } catch {
      toast.error("Could not restore the pig. Try again.");
    } finally {
      setRestoring(false);
    }
  }

  async function submit(addAnother: boolean) {
    if (inFlight.current) return;
    const errs: Record<string, string> = {};
    if (nameStatus === "taken") {
      warnDuplicateName();
      return;
    }
    if (!name.trim() && !tagId.trim()) errs.tagId = "Enter a name or a Tag ID";
    else if (tagStatus === "taken") errs.tagId = tagClash ? tagClash.message : "This tag ID already exists";
    if (!breed.trim()) errs.breed = "Required";
    if (!sex) errs.sex = "Choose a sex";
    if (!dob) errs.dob = "Required";
    else if (today && dob > today) errs.dob = "Cannot be in the future";
    const w = parseOptionalWeight(weight);
    if (!w.ok) errs.weight = w.message;
    // Text typed in a parent box but not picked: refuse, never silently save without that parent.
    if (motherDraft) errs.mother = "Pick a pig from the list, or clear the box";
    if (fatherDraft) errs.father = "Pick a pig from the list, or clear the box";
    if (inLitter && slots.full) errs.litter = "This litter already has all its piglets";
    setErrors(errs);
    if (Object.keys(errs).length || !w.ok) return;

    inFlight.current = true;
    setBusy(true);
    try {
      const res = await createPigAction({
        name: name.trim() || undefined,
        tagId: tagId.trim() || undefined,
        breed: breed.trim(),
        sex,
        dateOfBirth: dob,
        motherId: mother?.id ?? null,
        fatherId: father?.id ?? null,
        litterId: defaults.litterId,
        weightKg: w.value,
        // The weigh-in day is the farm's local day, not the UTC day of the server.
        weightMeasuredAt: localDateInputValue(),
        castrated: sex === "MALE" ? castrated : null,
        notes: notes || undefined,
      });

      if (!res.ok) {
        if (isRemovedClash(res)) {
          // The server's own message, word for word. A name or a tag? The message says which.
          const clash = { message: res.error, removedPigId: removedPigIdOf(res) };
          if (res.error.startsWith("The tag")) {
            setTagCheck({ tag: tagTrim, status: "taken", clash });
            setErrors((e) => ({ ...e, tagId: res.error }));
          } else {
            setNameStatus("taken");
            setNameClash(clash);
            setErrors((e) => ({ ...e, name: res.error }));
          }
          toast.error(res.error);
          return;
        }
        toast.error(res.error);
        if (res.code === "DUPLICATE_TAG_ID") setTagCheck({ tag: tagTrim, status: "taken" });
        if (res.code === "DUPLICATE_NAME") warnDuplicateName();
        return;
      }

      toast.success(`Added ${res.data.tagId}`, {
        action: { label: "View", onClick: () => router.push(`/pigs/${encodeURIComponent(res.data.tagId)}`) },
      });
      router.refresh();

      const nowAdded = addedCount + 1;
      const after = litterSlots(inLitter ? defaults.litterBornAlive : undefined, defaults.litterAdded, nowAdded);
      if (addAnother && !after.full) {
        // Sticky values stay in this component's own state (breed, birth date, parents, litter).
        setAddedCount(nowAdded);
        setSex(null);
        setWeight("");
        setCastrated(false);
        setNotes("");
        setErrors({});
        // Next pig: back to the pre-filled name (the next free one) and the recommended tag.
        setNameOverride(null);
        setNameClash(null);
        setTagOverride(null);
        setTagCheck(null);
        const nameRes = await suggestNameAction();
        if (nameRes.ok) {
          setSuggestedName(nameRes.data ?? "");
          setNameStatus(nameRes.data ? "ok" : "idle");
        }
        setTimeout(() => nameRef.current?.select(), 60);
      } else {
        if (addAnother && after.full) toast.success("All the litter's piglets are added");
        close();
      }
    } catch {
      toast.error("Could not save the pig. Check your connection and try again.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const litterLabel = defaults.litterNumber != null ? formatLitterNumber(defaults.litterNumber) : "litter";
  const subtitle = inLitter
    ? slots.remaining != null
      ? `${litterLabel} · ${slots.remaining} piglet${slots.remaining === 1 ? "" : "s"} left to add`
      : `${litterLabel} · ${addedCount} added this session`
    : addedCount > 0
      ? `${addedCount} added this session — breed, birth date and parents are kept`
      : "Enter ↵ saves · ⌘↵ saves & adds another";

  return (
    <Modal open={isOpen} onOpenChange={(o) => !o && close()} title="Add pig" subtitle={subtitle}>
      {/* A real form. Enter in a text box saves; Enter on a button presses that button; the
          picker handles its own Enter (choosing a pig) and stops it here. */}
      <form
        className="space-y-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit(false);
        }}
        onKeyDown={(e) => {
          const d = enterDecision({
            key: e.key,
            metaKey: e.metaKey,
            ctrlKey: e.ctrlKey,
            shiftKey: e.shiftKey,
            isComposing: e.nativeEvent.isComposing,
            keyCode: e.keyCode,
            defaultPrevented: e.defaultPrevented,
            targetTag: (e.target as HTMLElement).tagName,
          });
          if (d === "block") e.preventDefault();
          else if (d === "submit-another") {
            e.preventDefault();
            void submit(true);
          }
        }}
      >
        {inLitter && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-accent-soft px-3 py-2 text-sm">
            <span className="ear-tag">Litter {litterLabel}</span>
            <span className="text-ink-soft">
              Mother, father and birth date come from the litter and cannot be changed here.
            </span>
          </div>
        )}
        {errors.litter && <p className="field-error">{errors.litter}</p>}

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="field-label" htmlFor="qa-name">Name</label>
            <div className="relative">
              <input
                id="qa-name"
                ref={nameRef}
                className={`input font-tag ${errors.name || nameStatus === "taken" ? "input-error" : ""}`}
                value={name}
                maxLength={MAX_NAME_LENGTH}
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
            {nameClash ? (
              <ClashNote clash={nameClash} isAdmin={isAdmin} busy={restoring} onRestore={() => restoreRemoved(nameClash, "name")} />
            ) : errors.name ? (
              <p className="field-error">{errors.name}</p>
            ) : (
              <p id="qa-name-help" className="mt-1 text-[11px] text-ink-faint">
                {nameOverride === null ? (
                  suggestedName ? "Next free name. Edit it or clear it." : "Optional. Any name you like."
                ) : (
                  <>
                    Custom name.{" "}
                    {suggestedName && (
                      <button type="button" className="underline hover:text-ink" onClick={resetName}>
                        Use {suggestedName}
                      </button>
                    )}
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
              {breed && !breeds.includes(breed) && <option value={breed}>{breed}</option>}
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
              className={`input font-tag ${errors.tagId || tagStatus === "taken" ? "input-error" : ""}`}
              value={tagId}
              maxLength={MAX_TAG_LENGTH}
              onChange={(e) => onTagChange(e.target.value)}
              autoComplete="off"
              aria-describedby="qa-tag-help"
            />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs">
              {tagStatus === "checking" && <span className="text-ink-faint">…</span>}
              {tagStatus === "ok" && <Icon.Check className="text-ok" size={13} />}
              {tagStatus === "taken" && <span className="text-overdue">taken</span>}
            </span>
          </div>
          {tagClash ? (
            <ClashNote clash={tagClash} isAdmin={isAdmin} busy={restoring} onRestore={() => restoreRemoved(tagClash, "tag")} />
          ) : errors.tagId ? (
            <p className="field-error">{errors.tagId}</p>
          ) : (
            <p id="qa-tag-help" className="mt-1 text-[11px] text-ink-faint">
              {tagOverride === null ? (
                "Filled in from the name and the parents (name-sire-dam). Edit it, or clear it."
              ) : (
                <>
                  Custom tag.{" "}
                  <button type="button" className="underline hover:text-ink" onClick={resetTag}>
                    {recommendedTag && `Use ${recommendedTag}`}
                  </button>
                </>
              )}
            </p>
          )}
        </div>

        <div>
          <span className="field-label" id="qa-sex-label">Sex</span>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-labelledby="qa-sex-label">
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
              max={today || undefined}
              readOnly={inLitter}
              disabled={inLitter}
              aria-describedby={inLitter ? "qa-dob-help" : undefined}
              onChange={(e) => setDob(e.target.value)}
            />
            {inLitter ? (
              <p id="qa-dob-help" className="mt-1 text-[11px] text-ink-faint">From the litter.</p>
            ) : (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {DOB_SHORTCUTS.map((s) => (
                  <button
                    key={s.label}
                    type="button"
                    className={`rounded-full border px-2 py-0.5 font-tag text-[10.5px] transition-colors ${
                      dob === localDaysAgo(s.days)
                        ? "border-accent bg-accent-soft text-accent"
                        : "border-rule-strong text-ink-faint hover:text-ink"
                    }`}
                    onClick={() => setDob(localDaysAgo(s.days))}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            )}
            {errors.dob && <p className="field-error">{errors.dob}</p>}
          </div>
          <div>
            <label className="field-label" htmlFor="qa-weight">Weight (kg) — optional</label>
            <input
              id="qa-weight"
              className={`input font-tag ${errors.weight ? "input-error" : ""}`}
              inputMode="decimal"
              autoComplete="off"
              placeholder="e.g. 12.5"
              value={weight}
              aria-invalid={!!errors.weight}
              onChange={(e) => {
                setWeight(e.target.value);
                setErrors((x) => ({ ...x, weight: "" }));
              }}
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
        {inLitter ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <LockedParent label="Mother" pig={mother} />
            <LockedParent label="Father" pig={father} />
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <PigPicker label="Mother — optional" sex="FEMALE" forParent value={mother} onChange={setMother} onDraftChange={setMotherDraft} />
              {errors.mother && <p className="field-error">{errors.mother}</p>}
            </div>
            <div>
              <PigPicker label="Father — optional" sex="MALE" forParent value={father} onChange={setFather} onDraftChange={setFatherDraft} />
              {errors.father && <p className="field-error">{errors.father}</p>}
            </div>
          </div>
        )}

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
            disabled={busy || (inLitter && slots.full)}
            title="⌘⏎"
          >
            {busy ? "Saving…" : "Save & add another"}
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || (inLitter && slots.full)} title="⏎">
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** The server's message about a removed pig, word for word. An admin can bring that pig back. */
function ClashNote({
  clash,
  isAdmin,
  busy,
  onRestore,
}: {
  clash: RemovedClash;
  isAdmin: boolean;
  busy: boolean;
  onRestore: () => void;
}) {
  return (
    <div className="mt-1" role="alert">
      <p className="field-error">{clash.message}</p>
      {isAdmin && clash.removedPigId && (
        <button type="button" className="btn btn-secondary btn-sm mt-1.5" onClick={onRestore} disabled={busy}>
          {busy ? "Restoring…" : "Restore that pig"}
        </button>
      )}
    </div>
  );
}

function LockedParent({ label, pig }: { label: string; pig: PickedPig | null }) {
  return (
    <div>
      <span className="field-label">{label}</span>
      <div className="flex min-h-10 items-center gap-2 rounded-[10px] border border-rule-strong bg-sunken px-3 py-1.5">
        {pig ? (
          <>
            <span className="ear-tag">{pig.name ?? pig.tagId}</span>
            {pig.name && pig.tagId !== pig.name && (
              <span className="min-w-0 truncate font-tag text-[11px] text-ink-faint">{pig.tagId}</span>
            )}
          </>
        ) : (
          <span className="text-sm text-ink-faint">Unknown</span>
        )}
        <span className="ml-auto text-[11px] text-ink-faint">from the litter</span>
      </div>
    </div>
  );
}
