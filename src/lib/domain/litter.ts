// Litter numbers. A litter's real identity is its id; the number is the human label, unique per
// farm and handed out in order at farrowing (Farm.litterSeq). Pure functions, no database.

/** 12 -> "L-0012". Numbers above 9999 simply get longer ("L-12345"). */
export const formatLitterNumber = (n: number) => `L-${String(n).padStart(4, "0")}`;
