"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Modal } from "@/components/ui/Modal";
import { PigPicker, type PickedPig } from "@/components/pigs/PigPicker";
import { checkRelatednessAction, recordCrossingAction } from "@/server/actions";
import { MAX_RELATEDNESS_SUM } from "@/lib/domain/relatedness";
import { addDays, formatDay, localDateInputValue, parseDateOnly } from "@/lib/domain/dates";

export function RecordCrossingModal({
  open,
  onOpenChange,
  presetSow,
  gestationDays,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  presetSow?: PickedPig | null;
  /** The farm's gestation setting. */
  gestationDays: number;
}) {
  const router = useRouter();
  const [sow, setSow] = useState<PickedPig | null>(presetSow ?? null);
  const [boar, setBoar] = useState<PickedPig | null>(null);
  // Set when the family tree says the pair is too closely related (see lib/domain/relatedness.ts).
  const [relation, setRelation] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  // Set when the server says the sow is below the breeding age or weight on the crossing date.
  // Like the relatedness flow: the message is shown and a written reason unlocks the save.
  const [notEligible, setNotEligible] = useState<string | null>(null);
  const [eligReason, setEligReason] = useState("");
  const lastCheck = useRef(0);

  // Ask the server whenever both pigs are chosen; ignore an answer for an older pair.
  async function checkPair(nextSow: PickedPig | null, nextBoar: PickedPig | null) {
    const ticket = ++lastCheck.current;
    setRelation(null);
    setReason(""); // a reason belongs to one pair; never carry it to the next
    if (!nextSow || !nextBoar) return;
    const res = await checkRelatednessAction(nextSow.id, nextBoar.id);
    if (ticket !== lastCheck.current) return;
    if (res.ok && res.data.related) setRelation(res.data.description ?? "closely related");
  }
  function pickSow(v: PickedPig | null) {
    setSow(v);
    setNotEligible(null); // eligibility belongs to one sow on one date
    setEligReason("");
    checkPair(v, boar);
  }
  function pickBoar(v: PickedPig | null) {
    setBoar(v);
    checkPair(sow, v);
  }
  const [date, setDate] = useState(() => localDateInputValue());
  const [busy, setBusy] = useState(false);

  function changeDate(v: string) {
    setDate(v);
    setNotEligible(null); // her age on the crossing date changed
    setEligReason("");
  }

  const crossed = parseDateOnly(date);
  const due = crossed ? addDays(crossed, gestationDays) : null;

  async function submit() {
    if (!sow) {
      toast.error("Choose a sow");
      return;
    }
    if (!crossed) {
      toast.error("Enter the crossing date");
      return;
    }
    if (relation && !reason.trim()) {
      toast.error("Enter a reason to breed a closely related pair");
      return;
    }
    if (notEligible && !eligReason.trim()) {
      toast.error("Enter a reason to cross a sow below the breeding age or weight");
      return;
    }
    setBusy(true);
    try {
      const res = await recordCrossingAction({
        sowId: sow.id,
        boarId: boar?.id ?? null,
        crossingDate: date,
        overrideReason: relation ? reason.trim() : undefined,
        eligibilityOverrideReason: notEligible ? eligReason.trim() : undefined,
      });
      if (!res.ok) {
        if (res.code === "TOO_RELATED") setRelation((r) => r ?? "closely related");
        if (res.code === "NOT_ELIGIBLE") setNotEligible(res.error);
        toast.error(res.error);
        if (res.code === "CONFLICT") {
          // Someone else already crossed her: show the board as it is now.
          router.refresh();
          onOpenChange(false);
        }
        return;
      }
      toast.success(`${sow.name ?? sow.tagId} crossed${due ? `, due ${formatDay(due, { month: "short", day: "numeric" }, "en")}` : ""}`);
      router.refresh();
      onOpenChange(false);
    } catch {
      toast.error("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Record crossing"
      subtitle={`Gestation runs ${gestationDays} days from the crossing date`}
    >
      <div className="space-y-4">
        <PigPicker label="Sow (female)" sex="FEMALE" value={sow} onChange={pickSow} />
        <PigPicker
          label="Boar — optional (AI / off-farm allowed)"
          sex="MALE"
          value={boar}
          onChange={pickBoar}
          excludeId={sow?.id}
        />
        {relation && (
          <div role="alert" className="space-y-2 rounded-lg border border-overdue bg-sunken p-3.5 text-sm">
            <p className="font-semibold text-overdue">Too closely related</p>
            <p className="text-ink-soft">
              {sow?.name ?? sow?.tagId} and {boar?.name ?? boar?.tagId} are {relation}. Pairs that share an ancestor
              within {MAX_RELATEDNESS_SUM} generations in total are not bred. You can still record it with a reason.
            </p>
            <label className="field-label" htmlFor="rc-reason">Reason to breed anyway</label>
            <textarea
              id="rc-reason"
              className="input min-h-16 resize-y"
              value={reason}
              maxLength={500}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. no other boar available; breeding to a related line on purpose"
            />
          </div>
        )}
        {notEligible && (
          <div role="alert" className="space-y-2 rounded-lg border border-overdue bg-sunken p-3.5 text-sm">
            <p className="font-semibold text-overdue">Below the breeding age or weight</p>
            <p className="text-ink-soft">{notEligible} You can still record it with a reason.</p>
            <label className="field-label" htmlFor="rc-elig-reason">Reason to cross her anyway</label>
            <textarea
              id="rc-elig-reason"
              className="input min-h-16 resize-y"
              value={eligReason}
              maxLength={500}
              onChange={(e) => setEligReason(e.target.value)}
              placeholder="e.g. late-maturing line, weighed on a different scale, planned early crossing"
            />
          </div>
        )}
        <div>
          <label className="field-label" htmlFor="rc-date">Crossing date</label>
          <input
            id="rc-date"
            type="date"
            className="input font-tag"
            max={localDateInputValue()}
            value={date}
            onChange={(e) => changeDate(e.target.value)}
          />
          <p className="mt-1.5 text-xs text-ink-faint">
            Expected farrowing:{" "}
            <span className="font-tag font-semibold text-breeding">
              {due ? formatDay(due, { weekday: "short", month: "short", day: "numeric", year: "numeric" }, "en") : "-"}
            </span>
          </p>
        </div>
        <div className="flex justify-end gap-2 border-t border-dashed border-rule pt-4">
          <button className="btn btn-ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={submit} disabled={busy || !sow}>
            {busy ? "Saving…" : relation || notEligible ? "Record anyway" : "Record crossing"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
