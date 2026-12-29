"""Reading a herd-counts table: the file as a grid, the LAYOUT form, and the code that reads numbers.

THE DIVISION OF LABOUR (the same for the rule-based arm and the model arm)

    something looks at the file and fills in a small LAYOUT form          <- rules, or the model
    this module reads the numbers from the cells the form points at       <- code, never the model
    this module checks the numbers against each other and the date         <- code

The LAYOUT form (a plain dict, every key optional except `orientation`):

    orientation   "rows"    each class is a ROW (Boars, Sows...), the columns are measures (opening, closing...)
                  "columns" each class is a COLUMN header; one or more rows of numbers below (maybe a Date column)
                  "tidy"    one row per class with ONE count column (Class,Count); `date_col` lets a long
                            table (Date,Class,Count) hold several dates: the latest date is the snapshot
    label_col     (rows/tidy) column holding the class labels
    header_row    (columns) row holding the class labels
    closing_col   the column with the CURRENT count (the one the snapshot uses). In "tidy" the count column
    opening_col, plus_col, minus_col, deaths_col, sales_col   the other measures when the file has them.
                  plus/minus are the report's "Transfer +" and "Transfer -": WHAT THEY MEAN IS UNKNOWN, they
                  are only used for the check closing = opening + plus - minus - deaths - sales
    date_col      a column of dates (one per row)
    labels        {label text: class | "total" | "other"}   (label text exactly as written in the cell)
    date_text     the text (a whole cell, verbatim) that holds the as-of date or period, or None
    farm_name     the farm's name (a whole cell, verbatim) or None

Blank cell = 0 (a farm leaves zeros empty), and "-" counts as 0 too. A cell that is neither empty, "-", nor a whole
number is UNREADABLE: the class is left out and a problem is reported; nothing is guessed.
"""
from __future__ import annotations

import csv
import datetime
import io
import json
import re
from dataclasses import dataclass, field

from .counts_classes import CLASSES, TOTAL
from .counts_dates import read_dates

MEASURE_COLS = (("opening", "opening_col"), ("transfer_plus", "plus_col"), ("transfer_minus", "minus_col"),
                ("deaths", "deaths_col"), ("sales", "sales_col"), ("closing", "closing_col"))
MEASURES = tuple(m for m, _ in MEASURE_COLS)


# ---------------------------------------------------------------------------------------------
# 1. BYTES -> GRID
# ---------------------------------------------------------------------------------------------
@dataclass
class Grid:
    rows: list[list[str]]
    encoding: str
    delimiter: str

    def cell(self, r: int, c: int) -> str:
        if 0 <= r < len(self.rows) and 0 <= c < len(self.rows[r]):
            return self.rows[r][c].strip()
        return ""

    @property
    def width(self) -> int:
        return max((len(r) for r in self.rows), default=0)

    def nonblank_rows(self) -> list[int]:
        return [i for i, r in enumerate(self.rows) if any(c.strip() for c in r)]


def decode_bytes(data: bytes) -> tuple[str, str]:
    if data.startswith(b"\xef\xbb\xbf"):
        return data[3:].decode("utf-8", errors="replace"), "utf-8-sig"
    try:
        return data.decode("utf-8"), "utf-8"
    except UnicodeDecodeError:
        return data.decode("cp1252", errors="replace"), "cp1252"


def detect_delimiter(text: str) -> str:
    """The delimiter that splits the most early lines into 2+ cells (comma wins a tie)."""
    lines = [ln for ln in text.splitlines()[:60] if ln.strip()]
    best, best_score = ",", -1
    for d in (",", ";", "\t", "|"):
        score = sum(len(ln.split(d)) - 1 > 0 for ln in lines) * 1000 + sum(ln.count(d) for ln in lines)
        if score > best_score:
            best, best_score = d, score
    return best


def read_grid(data: bytes) -> Grid:
    text, enc = decode_bytes(data)
    delim = detect_delimiter(text)
    rows = [list(r) for r in csv.reader(io.StringIO(text, newline=""), delimiter=delim)]
    return Grid(rows, enc, delim)


# ---------------------------------------------------------------------------------------------
# 2. THE SNAPSHOT
# ---------------------------------------------------------------------------------------------
@dataclass
class Snapshot:
    farm_name: str | None = None
    date_text: str | None = None
    as_of: datetime.date | None = None
    period: tuple[datetime.date, datetime.date] | None = None
    date_status: str = "needs_person"            # "ok" | "needs_confirmation" (day/month order) | "needs_person" (no date)
    date_order: str | None = None
    closing: dict[str, int] = field(default_factory=dict)
    measures: dict[str, dict[str, int]] = field(default_factory=dict)      # measure -> {class: n}, incl. "closing"
    reported_totals: dict[str, int] = field(default_factory=dict)
    issues: list[tuple[str, str]] = field(default_factory=list)            # (kind, subject)
    problems: list[str] = field(default_factory=list)                      # things code could not read; a person should look
    layout: dict = field(default_factory=dict)

    def issue_set(self) -> set[tuple[str, str]]:
        return set(self.issues)


def parse_count(raw: str) -> int | None:
    """Blank or "-" = 0; "1,250" = 1250; "16.0" = 16; anything else (words, decimals, negatives) = None."""
    s = raw.strip().replace(" ", "")
    if s in ("", "-", "–", "—"):
        return 0
    if re.fullmatch(r"\d{1,3}(,\d{3})+|\d+", s):
        return int(s.replace(",", ""))
    if re.fullmatch(r"\d+\.0+", s):
        return int(float(s))
    return None


def _label_class(layout: dict, text: str) -> str | None:
    labels = layout.get("labels") or {}
    if text in labels:
        return labels[text]
    low = " ".join(text.split()).lower()
    for k, v in labels.items():
        if " ".join(k.split()).lower() == low:
            return v
    return None


def _is_int(x) -> bool:
    return isinstance(x, int) and not isinstance(x, bool)


def _col(layout: dict, key: str, grid: Grid, snap: Snapshot) -> int | None:
    v = layout.get(key)
    if v is None:
        return None
    if not _is_int(v) or v < 0 or v >= max(grid.width, 1):
        snap.problems.append(f"{key}={v!r} is not a column of this file")
        return None
    return v


# ---------------------------------------------------------------------------------------------
# 3. EXTRACTION: numbers come from the cells the layout points at
# ---------------------------------------------------------------------------------------------
def extract(grid: Grid, layout: dict, date_order: str | None = None) -> Snapshot:
    """Read the snapshot. `date_order` is a PERSON's decision ("day"/"month"); None lets code guess day-first
    (and the snapshot is then flagged `needs_confirmation`)."""
    snap = Snapshot(layout=layout)
    orient = layout.get("orientation")
    if orient in ("rows", "tidy"):
        _extract_rows(grid, layout, snap, date_order)
    elif orient == "columns":
        _extract_columns(grid, layout, snap, date_order)
    else:
        snap.problems.append(f"unknown orientation {orient!r}")
    _farm_and_dates(grid, layout, snap, date_order)
    _checks(grid, layout, snap)
    return snap


def _extract_rows(grid: Grid, layout: dict, snap: Snapshot, date_order: str | None) -> None:
    lab = _col(layout, "label_col", grid, snap)
    if lab is None:
        snap.problems.append("no label column")
        return
    cols = {m: _col(layout, key, grid, snap) for m, key in MEASURE_COLS}
    date_col = _col(layout, "date_col", grid, snap) if layout.get("orientation") == "tidy" else None
    rows_for: list[tuple[int, str, str]] = []                 # (row, label, class)
    for r in range(len(grid.rows)):
        text = grid.cell(r, lab)
        cls = _label_class(layout, text) if text else None
        if cls in CLASSES or cls == TOTAL:
            rows_for.append((r, text, cls))
    if date_col is not None:                                   # a long table: keep only the latest date's rows
        by_row = {}
        for r, _, _ in rows_for:
            rd = read_dates(grid.cell(r, date_col), date_order)
            if rd.as_of:
                by_row[r] = rd
                snap.date_order = snap.date_order or rd.order
                if rd.needs_confirmation:
                    snap.date_status = "needs_confirmation"
        if by_row:
            latest = max(rd.as_of for rd in by_row.values())
            rows_for = [t for t in rows_for if t[0] in by_row and by_row[t[0]].as_of == latest]
            snap.as_of, snap.date_text = latest, next(grid.cell(r, date_col) for r in by_row if by_row[r].as_of == latest)
            snap.date_status = "needs_confirmation" if any(rd.needs_confirmation for rd in by_row.values()) else "ok"
            snap.date_order = next((rd.order for rd in by_row.values() if rd.order), None)
    seen: set[str] = set()
    for r, text, cls in rows_for:
        if cls == TOTAL:
            for m, c in cols.items():
                if c is not None and m not in snap.reported_totals:
                    n = parse_count(grid.cell(r, c))
                    if n is not None:
                        snap.reported_totals[m] = n
            continue
        if cls in seen:
            snap.problems.append(f"two rows name the class {cls}: the first is used")
            continue
        seen.add(cls)
        for m, c in cols.items():
            if c is None:
                continue
            n = parse_count(grid.cell(r, c))
            if n is None:
                snap.problems.append(f"cannot read {grid.cell(r, c)!r} as a count ({text}, {m})")
                continue
            snap.measures.setdefault(m, {})[cls] = n
    snap.closing = dict(snap.measures.get("closing", {}))
    _unmapped_rows(grid, layout, lab, snap)


def _unmapped_rows(grid: Grid, layout: dict, lab: int, snap: Snapshot) -> None:
    """Rows in the label column's block that have a label but no class: counts we did NOT read."""
    labelled = [r for r in range(len(grid.rows)) if grid.cell(r, lab) and _label_class(layout, grid.cell(r, lab)) in CLASSES + (TOTAL,)]
    if not labelled:
        return
    lo, hi = min(labelled), max(labelled)
    while hi + 1 < len(grid.rows) and grid.cell(hi + 1, lab):          # a labelled row just after the last known one
        hi += 1
    for r in range(lo, hi + 1):
        text = grid.cell(r, lab)
        if text and _label_class(layout, text) in (None,) and any(c.strip() for k, c in enumerate(grid.rows[r]) if k != lab):
            snap.problems.append(f"row {text!r} has numbers but no class: not read")


def _extract_columns(grid: Grid, layout: dict, snap: Snapshot, date_order: str | None) -> None:
    hr = layout.get("header_row")
    if not _is_int(hr) or not 0 <= hr < len(grid.rows):
        snap.problems.append("no header row")
        return
    date_col = _col(layout, "date_col", grid, snap)
    class_cols: dict[int, str] = {}
    total_col = None
    for c in range(len(grid.rows[hr])):
        cls = _label_class(layout, grid.cell(hr, c)) if grid.cell(hr, c) else None
        if cls == TOTAL:
            total_col = c
        elif cls in CLASSES:
            if cls in class_cols.values():
                snap.problems.append(f"two columns name the class {cls}: the first is used")
            else:
                class_cols[c] = cls
    data_rows = []
    for r in range(hr + 1, len(grid.rows)):
        if any(grid.cell(r, c) for c in class_cols):
            data_rows.append(r)
    if not data_rows or not class_cols:
        snap.problems.append("no data rows under the class columns")
        return
    chosen = data_rows[-1]
    snap.date_status = "needs_person"
    if date_col is not None:
        dated = {}
        for r in data_rows:
            rd = read_dates(grid.cell(r, date_col), date_order)
            if rd.as_of:
                dated[r] = rd
        if dated:
            chosen = max(dated, key=lambda r: dated[r].as_of)
            rd = dated[chosen]
            snap.as_of, snap.date_text = rd.as_of, grid.cell(chosen, date_col)
            snap.date_status = "needs_confirmation" if any(d.needs_confirmation for d in dated.values()) else "ok"
            snap.date_order = next((d.order for d in dated.values() if d.order), None)
        elif len(data_rows) > 1:
            snap.problems.append("several rows and no readable date: the last row is used")
    elif len(data_rows) > 1:
        snap.problems.append("several rows and no date column: the last row is used")
    for c, cls in class_cols.items():
        n = parse_count(grid.cell(chosen, c))
        if n is None:
            snap.problems.append(f"cannot read {grid.cell(chosen, c)!r} as a count ({cls})")
            continue
        snap.closing[cls] = n
    snap.measures["closing"] = dict(snap.closing)
    if total_col is not None:
        # every data row is checked, not only the chosen one
        for r in data_rows:
            vals = [parse_count(grid.cell(r, c)) for c in class_cols]
            tot = parse_count(grid.cell(r, total_col))
            if None not in vals and tot is not None and sum(vals) != tot:
                snap.issues.append(("total_mismatch", "closing"))
                break
        t = parse_count(grid.cell(chosen, total_col))
        if t is not None:
            snap.reported_totals["closing"] = t
    # headers that are neither a class, the total, the date nor a labelled "other"
    for c in range(len(grid.rows[hr])):
        h = grid.cell(hr, c)
        if h and c not in class_cols and c != total_col and c != date_col and _label_class(layout, h) is None and re.search(r"\d", " ".join(grid.cell(r, c) for r in data_rows)):
            snap.problems.append(f"column {h!r} has numbers but no class: not read")


def _farm_and_dates(grid: Grid, layout: dict, snap: Snapshot, date_order: str | None) -> None:
    fn = layout.get("farm_name")
    snap.farm_name = fn.strip() if isinstance(fn, str) and fn.strip() else None
    txt = layout.get("date_text")
    if snap.as_of is None:
        if isinstance(txt, str) and txt.strip():
            rd = read_dates(txt, date_order)
            snap.date_text = txt
            if rd.dates:
                snap.as_of, snap.period = rd.as_of, rd.period
                snap.date_order = rd.order
                snap.date_status = "needs_confirmation" if rd.needs_confirmation else "ok"
            else:
                snap.problems.append(f"no readable date in {txt!r}")
        if snap.as_of is None:
            snap.date_status = "needs_person"
    elif isinstance(txt, str) and txt.strip() and snap.period is None:
        snap.period = read_dates(txt, date_order).period


def _checks(grid: Grid, layout: dict, snap: Snapshot) -> None:
    m = snap.measures
    # closing = opening + plus - minus - deaths - sales, per class (only when the file has opening, closing and a flow)
    if "opening" in m and "closing" in m and any(k in m for k in ("transfer_plus", "transfer_minus", "deaths", "sales")):
        for cls in snap.closing:
            if cls not in m["opening"]:
                continue
            exp = m["opening"][cls] + m.get("transfer_plus", {}).get(cls, 0) - m.get("transfer_minus", {}).get(cls, 0) \
                - m.get("deaths", {}).get(cls, 0) - m.get("sales", {}).get(cls, 0)
            if exp != snap.closing[cls]:
                snap.issues.append(("closing_mismatch", cls))
    # a Totals row = the sum of the class rows, per measure (skipped when a row with numbers was not read)
    if layout.get("orientation") in ("rows", "tidy") and not any("not read" in p for p in snap.problems):
        for meas, tot in snap.reported_totals.items():
            vals = m.get(meas, {})
            if vals and sum(vals.values()) != tot:
                snap.issues.append(("total_mismatch", meas))
    # a weekly report covers 7 days
    if snap.period and any(re.search(r"week", " ".join(r), re.I) for r in grid.rows[:6]):
        a, b = snap.period
        if (b - a).days != 6:
            snap.issues.append(("period_not_7_days", "period"))
    snap.issues = list(dict.fromkeys(snap.issues))


def check_continuity(previous: Snapshot, following: Snapshot) -> list[tuple[str, str]]:
    """Across two weekly reports: this week's opening should equal last week's closing, per class.
    (The real June 2026 file fails this: week 3 opens piglets at 71, week 2 closed at 78.)"""
    out = []
    for cls, n in following.measures.get("opening", {}).items():
        if cls in previous.closing and previous.closing[cls] != n:
            out.append(("opening_not_previous_closing", cls))
    return out


# ---------------------------------------------------------------------------------------------
# 4. A PROFILE FOR A MODEL: the first lines, cells numbered
# ---------------------------------------------------------------------------------------------
MAX_PROFILE_LINES = 40
MAX_CELL_CHARS = 60


def clip(text: str, n: int = MAX_CELL_CHARS) -> str:
    text = text.strip()
    return text if len(text) <= n else text[:n] + "..."


def profile_lines(grid: Grid, limit: int = MAX_PROFILE_LINES) -> list[str]:
    """`r6: c0="Boars" c1="2" c6="2"` for the first `limit` NON-EMPTY lines. Only filled cells are listed, so the
    column numbers in the text are the real ones."""
    out = []
    for r in grid.nonblank_rows()[:limit]:
        cells = " ".join(f"c{c}={json.dumps(clip(v), ensure_ascii=False)}" for c, v in enumerate(grid.rows[r]) if v.strip())
        out.append(f"r{r}: {cells}")
    return out
