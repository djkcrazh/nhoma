"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Modal } from "@/components/ui/Modal";
import { PigPicker } from "./PigPicker";
import { listBreedsAction, updatePigAction } from "@/server/actions";
import { MAX_NAME_LENGTH, MAX_TAG_LENGTH } from "@/lib/domain/names";
import { localDateInputValue, toDateInput } from "@/lib/domain/dates";
import { enterDecision } from "@/lib/ui/keyboard";

interface EditablePig {
  id: string;
  /** What is shown for the pig: its tag, or its name when it has no tag. */
  tagId: string;
  name?: string | null;
  /** False when the pig has no tag and `tagId` above is really its name. */
  hasTag?: boolean;
  breed: string;
  sex: "MALE" | "FEMALE";
  dateOfBirth: string;
  mother: { id: string; tagId: string; name?: string | null } | null;
  father: { id: string; tagId: string; name?: string | null } | null;
  castrated: boolean | null;
  readyForCrossing: boolean;
  breedingStock: boolean;
  status: string;
  /** Sent back as expectedUpdatedAt: a save is refused if someone else changed the pig meanwhile. */
  updatedAt?: string;
  /** The litter the pig was born into. A litter pig's birth date is the litter's, so it is read-only. */
  litter?: { id: string; number: number; numberLabel: string; farrowedAt: string } | null;
}

export function EditPigModal({
  pig,
  open,
  onOpenChange,
}: {
  pig: EditablePig;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isAdmin: boolean;
}) {
  const router = useRouter();
  // A pig without a tag starts with an empty Tag ID box. Showing its name there would
  // silently give it a tag the next time anything is saved.
  const originalTag = pig.hasTag === false ? "" : pig.tagId;
  const originalName = pig.name ?? "";
  const [tagId, setTagId] = useState(originalTag);
  const [name, setName] = useState(originalName);
  const [breed, setBreed] = useState(pig.breed);
  const [breeds, setBreeds] = useState<string[]>([]);
  const originalDob = toDateInput(pig.dateOfBirth); // the stored calendar day (UTC), not shifted by the viewer's zone
  const [today] = useState(() => localDateInputValue());
  const [dob, setDob] = useState(originalDob);
  const [motherDraft, setMotherDraft] = useState("");
  const [fatherDraft, setFatherDraft] = useState("");
  const [conflict, setConflict] = useState(false);
  const inFlight = useRef(false);
  const [mother, setMother] = useState(pig.mother);
  const [father, setFather] = useState(pig.father);
  const [castrated, setCastrated] = useState(!!pig.castrated);
  const [readyForCrossing, setReadyForCrossing] = useState(pig.readyForCrossing);
  const [breedingStock, setBreedingStock] = useState(pig.breedingStock);
  const [inactive, setInactive] = useState(pig.status === "INACTIVE");
  const [busy, setBusy] = useState(false);
  const [nameTaken, setNameTaken] = useState(false);

  useEffect(() => {
    listBreedsAction().then((res) => {
      if (res.ok) setBreeds(res.data);
    });
  }, []);

  async function submit() {
    if (inFlight.current) return;
    if (motherDraft || fatherDraft) {
      toast.error("Pick the parent from the list, or clear the box");
      return;
    }
    if (!breed.trim()) {
      toast.error("Breed is required");
      return;
    }
    if (!tagId.trim() && !name.trim()) {
      toast.error("A pig needs a Tag ID or a name");
      return;
    }
    inFlight.current = true;
    setBusy(true);
    try {
      const res = await updatePigAction(pig.id, {
        // Only send what changed, so an unrelated edit never touches the tag, the name, the
        // birth date or the parents (and never trips a rule about something nobody edited).
        ...(tagId.trim() !== originalTag ? { tagId: tagId.trim() || null } : {}),
        ...(name.trim() !== originalName ? { name: name.trim() || null } : {}),
        breed: breed.trim(),
        ...(dob !== originalDob ? { dateOfBirth: dob } : {}),
        ...((mother?.id ?? null) !== (pig.mother?.id ?? null) ? { motherId: mother?.id ?? null } : {}),
        ...((father?.id ?? null) !== (pig.father?.id ?? null) ? { fatherId: father?.id ?? null } : {}),
        ...(pig.sex === "MALE" ? { castrated } : {}),
        readyForCrossing,
        breedingStock,
        ...(inactive !== (pig.status === "INACTIVE")
          ? { status: inactive ? ("INACTIVE" as const) : ("HEALTHY" as const) }
          : {}),
        ...(pig.updatedAt ? { expectedUpdatedAt: pig.updatedAt } : {}),
      });
      if (!res.ok) {
        if (res.code === "CONFLICT") {
          setConflict(true);
        } else if (res.code === "DUPLICATE_NAME") {
          toast.warning("Can't have two pigs with the same name. Please enter a different name.");
          setNameTaken(true);
        } else toast.error(res.error);
        return;
      }
      const shownAs = tagId.trim() || name.trim();
      toast.success(`${shownAs} updated`);
      router.refresh();
      onOpenChange(false);
      // The page address is the tag (or the name when there is no tag): follow it if it changed.
      if (shownAs !== pig.tagId) router.push(`/pigs/${encodeURIComponent(shownAs)}`);
    } catch {
      toast.error("Could not save. Check your connection and try again.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function reload() {
    router.refresh();
    onOpenChange(false);
  }

  return (
    <Modal open={open} onOpenChange={onOpenChange} title={`Edit ${pig.tagId}`}>
      <form
        className="space-y-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        onKeyDown={(e) => {
          if (enterDecision({ key: e.key, isComposing: e.nativeEvent.isComposing, keyCode: e.keyCode, defaultPrevented: e.defaultPrevented }) === "block") {
            e.preventDefault();
          }
        }}
      >
        {pig.litter && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-accent-soft px-3 py-2 text-sm">
            <span className="ear-tag">Litter {pig.litter.numberLabel}</span>
            <span className="text-ink-soft">Born in this litter, so the birth date comes from the litter.</span>
          </div>
        )}
        {conflict && (
          <div className="rounded-lg bg-sunken px-3 py-2.5 text-sm" role="alert">
            <p className="text-overdue">Someone else changed this pig. Reload and try again.</p>
            <button type="button" className="btn btn-secondary btn-sm mt-2" onClick={reload}>
              Reload
            </button>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="field-label" htmlFor="ep-name">Name</label>
            <input
              id="ep-name"
              className={`input font-tag ${nameTaken ? "input-error" : ""}`}
              value={name}
              maxLength={MAX_NAME_LENGTH}
              onChange={(e) => {
                setName(e.target.value);
                setNameTaken(false);
              }}
              placeholder="Optional"
            />
            {nameTaken && <p className="field-error">Can&apos;t have two pigs with the same name</p>}
          </div>
          <div>
            <label className="field-label" htmlFor="ep-tag">Tag ID</label>
            <input
              id="ep-tag"
              className="input font-tag"
              value={tagId}
              maxLength={MAX_TAG_LENGTH}
              onChange={(e) => setTagId(e.target.value.toUpperCase())}
              placeholder="Optional"
            />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="field-label" htmlFor="ep-breed">Breed</label>
            <select id="ep-breed" className="select" value={breed} onChange={(e) => setBreed(e.target.value)}>
              {!breeds.includes(breed) && breed && <option value={breed}>{breed}</option>}
              <option value="">Select breed…</option>
              {breeds.map((b) => (
                <option key={b} value={b}>{b}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="field-label" htmlFor="ep-dob">Date of birth</label>
            <input
              id="ep-dob"
              type="date"
              className="input font-tag"
              value={dob}
              max={today}
              readOnly={!!pig.litter}
              disabled={!!pig.litter}
              onChange={(e) => setDob(e.target.value)}
            />
          </div>
        </div>
        {/* Stacked on phones — see QuickAddModal for the reasoning. */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <PigPicker label="Mother" sex="FEMALE" forParent value={mother} onChange={setMother} excludeId={pig.id} onDraftChange={setMotherDraft} />
          <PigPicker label="Father" sex="MALE" forParent value={father} onChange={setFather} excludeId={pig.id} onDraftChange={setFatherDraft} />
        </div>
        <div className="space-y-2 rounded-lg bg-sunken p-3.5">
          {pig.sex === "MALE" && (
            <Check label="Castrated" checked={castrated} onChange={setCastrated} />
          )}
          {pig.sex === "FEMALE" && (
            <Check label="Ready for crossing (manual flag)" checked={readyForCrossing} onChange={setReadyForCrossing} />
          )}
          <Check label="Breeding stock — never list as market ready" checked={breedingStock} onChange={setBreedingStock} />
          <Check label="Inactive — hide from active lists" checked={inactive} onChange={setInactive} />
        </div>
        <div className="flex justify-end gap-2 border-t border-dashed border-rule pt-4">
          <button type="button" className="btn btn-ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Saving…" : "Save changes"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function Check({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex items-center gap-2.5 text-sm">
      <input
        type="checkbox"
        className="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      {label}
    </label>
  );
}
