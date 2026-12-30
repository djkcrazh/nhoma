"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Modal } from "@/components/ui/Modal";
import { recordWeightAction } from "@/server/actions";
import { localDateInputValue } from "@/lib/domain/dates";
import { enterDecision } from "@/lib/ui/keyboard";
import { parseWeightInput } from "@/lib/ui/weight-input";

export function RecordWeightModal({
  pig,
  open,
  onOpenChange,
}: {
  pig: { id: string; tagId: string; weightKg?: number | null };
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [weight, setWeight] = useState("");
  // "Today" on the farmer's own clock, not the UTC day (which is tomorrow in the evening).
  const [today] = useState(() => localDateInputValue());
  const [date, setDate] = useState(today);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false); // a second Enter or click before the first answer comes back

  async function submit() {
    if (inFlight.current) return;
    const parsed = parseWeightInput(weight);
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }
    if (!date) {
      setError("Choose the day it was weighed");
      return;
    }
    inFlight.current = true;
    setBusy(true);
    try {
      const res = await recordWeightAction({ pigId: pig.id, weightKg: parsed.value, measuredAt: date });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      if (res.data.weightDropPct) {
        toast.warning(`Recorded — note: ${res.data.weightDropPct.toFixed(0)}% below the previous weight`);
      } else {
        toast.success(`${pig.tagId}: ${parsed.value} kg recorded`);
      }
      router.refresh();
      onOpenChange(false);
    } catch {
      toast.error("Could not save the weight. Check your connection and try again.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={`Record weight — ${pig.tagId}`}
      subtitle={pig.weightKg != null ? `Last recorded: ${pig.weightKg} kg` : "No previous weight"}
    >
      {/* A real form: Enter in a field saves; Enter on Cancel presses Cancel. */}
      <form
        className="space-y-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        onKeyDown={(e) => {
          if (enterDecision({ key: e.key, isComposing: e.nativeEvent.isComposing, keyCode: e.keyCode, defaultPrevented: e.defaultPrevented }) === "block") {
            e.preventDefault(); // Enter that ends an IME composition must not save
          }
        }}
      >
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="field-label" htmlFor="rw-weight">Weight (kg)</label>
            <input
              id="rw-weight"
              className={`input font-tag text-lg ${error ? "input-error" : ""}`}
              inputMode="decimal"
              autoFocus
              autoComplete="off"
              aria-invalid={!!error}
              aria-describedby={error ? "rw-weight-error" : undefined}
              value={weight}
              onChange={(e) => {
                setWeight(e.target.value);
                setError(null);
              }}
            />
            {error && (
              <p id="rw-weight-error" className="field-error">
                {error}
              </p>
            )}
          </div>
          <div>
            <label className="field-label" htmlFor="rw-date">Measured on</label>
            <input
              id="rw-date"
              type="date"
              className="input font-tag"
              max={today}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
        </div>
        <div className="flex justify-end gap-2 border-t border-dashed border-rule pt-4">
          <button type="button" className="btn btn-ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Saving…" : "Save weight"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
