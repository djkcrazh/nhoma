// Keyboard rules for forms in dialogs. Pure: takes a description of a keydown, decides.
//
// THE BUG THIS REPLACES: the modal had onKeyDown on a wrapper <div>, so EVERY Enter inside it
// submitted: picking a parent in the picker (Enter), pressing Enter on Cancel, or confirming an
// IME composition (Japanese/Chinese/Korean) all saved the form. Now a real <form onSubmit> does
// plain Enter natively (Enter on a text box submits, Enter on a button presses that button, and
// a keydown whose default was prevented by the picker never submits). This helper only covers
// what the browser does not: block Enter while an IME is composing, and Cmd/Ctrl+Enter.

export interface KeyDescriptor {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  /** event.nativeEvent.isComposing */
  isComposing?: boolean;
  /** event.keyCode: Safari reports 229 for the Enter that ends an IME composition */
  keyCode?: number;
  defaultPrevented?: boolean;
  targetTag?: string; // upper case, e.g. "TEXTAREA"
}

export type EnterDecision =
  | "ignore" // not our business (not Enter, or another handler already took it)
  | "native" // plain Enter: the form's own submit handles it, do nothing here
  | "block" // preventDefault and do nothing (IME composing)
  | "submit-another"; // Cmd/Ctrl+Enter: preventDefault and "Save & add another"

export function enterDecision(k: KeyDescriptor): EnterDecision {
  if (k.key !== "Enter") return "ignore";
  if (k.isComposing || k.keyCode === 229) return "block";
  if (k.defaultPrevented) return "ignore";
  if (k.metaKey || k.ctrlKey) return "submit-another";
  return "native";
}

/** Should an Enter in a single-line field do its action (add a note, search)? No while composing,
 *  no with a modifier, and not when something else already handled it. */
export function plainEnter(k: KeyDescriptor): boolean {
  return k.key === "Enter" && !k.isComposing && k.keyCode !== 229 && !k.defaultPrevented && !k.metaKey && !k.ctrlKey && !k.shiftKey && !k.altKey;
}
