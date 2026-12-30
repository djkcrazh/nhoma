// Weight typed into a text box. Pure; shared by Quick Add and Record weight.
//
// People type "12,5" with a decimal comma. `Number("12,5")` is NaN, which used to reject it or,
// worse, read as nothing. We accept one comma or one dot as the decimal mark and refuse anything
// ambiguous (a thousands separator like "1,234.5") with a message that says what to do.

export const MAX_WEIGHT_KG = 2000; // the server's own limit (pigCreateSchema / weightCreateSchema)

export type WeightParse = { ok: true; value: number } | { ok: false; message: string };

export function parseWeightInput(raw: string): WeightParse {
  const text = raw.trim().replace(/\s+/g, "");
  if (!text) return { ok: false, message: "Enter a weight in kg, for example 12.5" };
  if (!/^(\d+([.,]\d*)?|[.,]\d+)$/.test(text)) {
    return { ok: false, message: "Use digits and one decimal point or comma, for example 12.5 or 12,5" };
  }
  const value = Number(text.replace(",", "."));
  if (!Number.isFinite(value) || value <= 0) return { ok: false, message: "Weight must be more than 0 kg" };
  if (value > MAX_WEIGHT_KG) return { ok: false, message: `Weight cannot be more than ${MAX_WEIGHT_KG} kg` };
  return { ok: true, value };
}

/** For an optional weight box: blank is fine and means "no weight". */
export function parseOptionalWeight(raw: string): WeightParse | { ok: true; value: null } {
  if (!raw.trim()) return { ok: true, value: null };
  return parseWeightInput(raw);
}
