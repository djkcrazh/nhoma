"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Modal } from "@/components/ui/Modal";
import { PigPicker } from "./PigPicker";
import { listBreedsAction, updatePigAction } from "@/server/actions";
import { MAX_NAME_LENGTH, MAX_TAG_LENGTH } from "@/lib/domain/names";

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
  const [dob, setDob] = useState(pig.dateOfBirth.slice(0, 10));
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
    if (!breed.trim()) {
      toast.error("Breed is required");
      return;
    }
    if (!tagId.trim() && !name.trim()) {
      toast.error("A pig needs a Tag ID or a name");
      return;
    }
    setBusy(true);
    const res = await updatePigAction(pig.id, {
      // Only send what changed, so an unrelated edit never touches the tag or the name.
      ...(tagId.trim() !== originalTag ? { tagId: tagId.trim() || null } : {}),
      ...(name.trim() !== originalName ? { name: name.trim() || null } : {}),
      breed: breed.trim(),
      dateOfBirth: dob,
      motherId: mother?.id ?? null,
      fatherId: father?.id ?? null,
      ...(pig.sex === "MALE" ? { castrated } : {}),
      readyForCrossing,
      breedingStock,
      ...(inactive !== (pig.status === "INACTIVE")
        ? { status: inactive ? ("INACTIVE" as const) : ("HEALTHY" as const) }
        : {}),
    });
    setBusy(false);
    if (!res.ok) {
      if (res.code === "DUPLICATE_NAME") {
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
  }

  return (
    <Modal open={open} onOpenChange={onOpenChange} title={`Edit ${pig.tagId}`}>
      <div className="space-y-4">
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
            <label className="field-label">Breed</label>
            <select className="select" value={breed} onChange={(e) => setBreed(e.target.value)}>
              {!breeds.includes(breed) && breed && <option value={breed}>{breed}</option>}
              <option value="">Select breed…</option>
              {breeds.map((b) => (
                <option key={b} value={b}>{b}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="field-label">Date of birth</label>
            <input
              type="date"
              className="input font-tag"
              value={dob}
              max={new Date().toISOString().slice(0, 10)}
              onChange={(e) => setDob(e.target.value)}
            />
          </div>
        </div>
        {/* Stacked on phones — see QuickAddModal for the reasoning. */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <PigPicker label="Mother" sex="FEMALE" value={mother} onChange={setMother} excludeId={pig.id} />
          <PigPicker label="Father" sex="MALE" value={father} onChange={setFather} excludeId={pig.id} />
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
          <button className="btn btn-ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={submit} disabled={busy}>
            {busy ? "Saving…" : "Save changes"}
          </button>
        </div>
      </div>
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
