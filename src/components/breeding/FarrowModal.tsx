"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Modal } from "@/components/ui/Modal";
import { recordFarrowingAction } from "@/server/actions";
import { useQuickAddStore } from "@/stores/quickAdd";
import { addDays, daysBetween, localDateInputValue, parseDateOnly, toDateInput } from "@/lib/domain/dates";
import { formatLitterNumber } from "@/lib/domain/litter";
import type { Pregnancy } from "./BreedingBoard";

/** The most piglets a litter can plausibly have, alive or stillborn, each (same limit as the server). */
const MAX_COUNT = 40;

interface Recorded {
  litterId: string;
  litterNumber: number;
  boarId: string | null;
  bornAlive: number;
  stillborn: number;
  day: string; // YYYY-MM-DD
}

export function FarrowModal({
  pregnancy,
  open,
  onOpenChange,
}: {
  pregnancy: Pregnancy;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const openQuickAdd = useQuickAddStore((s) => s.open);
  const [date, setDate] = useState(() => localDateInputValue());
  const [alive, setAlive] = useState("");
  const [stillborn, setStillborn] = useState("0");
  const [busy, setBusy] = useState(false);
  // Set once the farrowing is saved: the dialog then offers to add the piglets.
  const [recorded, setRecorded] = useState<Recorded | null>(null);

  // Farrowing must come strictly AFTER the crossing day, and not be in the future.
  const crossingDay = toDateInput(pregnancy.crossingDate);
  const earliest = toDateInput(addDays(new Date(pregnancy.crossingDate), 1));

  async function submit() {
    const a = Number(alive);
    const s = Number(stillborn === "" ? 0 : stillborn);
    if (alive.trim() === "" || !Number.isInteger(a) || a < 0 || a > MAX_COUNT) {
      toast.error(`Born alive must be a whole number from 0 to ${MAX_COUNT}`);
      return;
    }
    if (!Number.isInteger(s) || s < 0 || s > MAX_COUNT) {
      toast.error(`Stillborn must be a whole number from 0 to ${MAX_COUNT}`);
      return;
    }
    if (a + s < 1) {
      toast.error("A litter needs at least one piglet, alive or stillborn");
      return;
    }
    const day = parseDateOnly(date);
    if (!day) {
      toast.error("Enter the farrowing date");
      return;
    }
    if (daysBetween(parseDateOnly(crossingDay) as Date, day) <= 0) {
      toast.error("The farrowing date must be after the crossing date");
      return;
    }
    setBusy(true);
    try {
      const res = await recordFarrowingAction({
        breedingId: pregnancy.id,
        farrowedAt: date,
        bornAlive: a,
        stillborn: s,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(`${pregnancy.sowTag} farrowed ${formatLitterNumber(res.data.litterNumber)}: ${a} alive`);
      setRecorded({
        litterId: res.data.litterId,
        litterNumber: res.data.litterNumber,
        boarId: res.data.boarId,
        bornAlive: a,
        stillborn: s,
        day: date,
      });
      router.refresh();
    } catch {
      toast.error("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  function addPiglets() {
    if (!recorded) return;
    // Pre-fill Quick Add: the litter fixes mother, father, birth date and breed for every piglet.
    openQuickAdd({
      breed: pregnancy.sowBreed,
      dateOfBirth: recorded.day,
      motherId: pregnancy.sowId,
      motherTag: pregnancy.sowTag,
      fatherId: recorded.boarId ?? undefined,
      fatherTag: recorded.boarId ? (pregnancy.boarTag ?? undefined) : undefined,
      litterId: recorded.litterId,
      litterNumber: recorded.litterNumber,
      litterBornAlive: recorded.bornAlive,
      litterAdded: 0,
    });
    onOpenChange(false);
  }

  if (recorded) {
    return (
      <Modal
        open={open}
        onOpenChange={onOpenChange}
        title={`Farrowing recorded: ${formatLitterNumber(recorded.litterNumber)}`}
        subtitle={`${pregnancy.sowTag}: ${recorded.bornAlive} alive${recorded.stillborn > 0 ? `, ${recorded.stillborn} stillborn` : ""}`}
      >
        <div className="space-y-4">
          <p className="text-sm text-ink-soft">
            {recorded.bornAlive > 0
              ? "Add the piglets now and they are linked to this litter, with the mother, father, birth date and breed filled in."
              : "No piglets were born alive, so there is nothing to add."}
          </p>
          <div className="flex flex-wrap justify-end gap-2 border-t border-dashed border-rule pt-4">
            <button className="btn btn-ghost" onClick={() => onOpenChange(false)}>
              Done
            </button>
            {recorded.bornAlive > 0 && (
              <button className="btn btn-primary" onClick={addPiglets} autoFocus>
                Add the piglets now →
              </button>
            )}
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={`Record farrowing: ${pregnancy.sowTag}`}
      subtitle={`Day ${pregnancy.daysPregnant} of ${pregnancy.gestationDays}${pregnancy.isOverdue ? ` (+${pregnancy.overdueDays} overdue)` : ""}`}
    >
      <div className="space-y-4">
        <div>
          <label className="field-label" htmlFor="fw-date">Farrowing date</label>
          <input
            id="fw-date"
            type="date"
            className="input font-tag"
            value={date}
            min={earliest}
            max={localDateInputValue()}
            onChange={(e) => setDate(e.target.value)}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="field-label" htmlFor="fw-alive">Born alive</label>
            <input
              id="fw-alive"
              className="input font-tag text-lg"
              inputMode="numeric"
              autoFocus
              value={alive}
              onChange={(e) => setAlive(e.target.value)}
            />
          </div>
          <div>
            <label className="field-label" htmlFor="fw-still">Stillborn</label>
            <input
              id="fw-still"
              className="input font-tag text-lg"
              inputMode="numeric"
              value={stillborn}
              onChange={(e) => setStillborn(e.target.value)}
            />
          </div>
        </div>
        <p className="text-xs text-ink-faint">At least one piglet, alive or stillborn. The litter gets its number when you save.</p>
        <div className="flex flex-wrap justify-end gap-2 border-t border-dashed border-rule pt-4">
          <button className="btn btn-ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={submit} disabled={busy}>
            {busy ? "Saving…" : "Save farrowing"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
