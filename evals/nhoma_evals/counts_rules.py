"""The FREE rule-based arm: decide the route of a file, and read a counts table whose layout it recognises.

    route_rules(grid, hint)  ->  Route(route, confidence, reasons, layout)

route is one of  pig_records | herd_counts | unsure.

EVIDENCE FOR herd_counts (a counts table)
  * the class word table (counts_classes.LEXICON) finds >= 3 DIFFERENT classes in one column (classes as rows) or one
    row (classes as columns), each named once (a ledger that repeats "Finishers" on 8 lines is not a counts table,
    unless a date column explains the repeats: the long Date,Class,Count shape);
  * the numbers line up under/next to them (the extractor reads >= 3 classes).
EVIDENCE FOR pig_records (one row per pig)
  * several data rows, an ID-like column (unique tags such as GH-0001), a sex-like column (M/F, Male/Female, Sow...),
    a birth-date-like column, a breed-like header; and, when available, what the importer's own `suggest` op found
    (`hint`: which of tagId/sex/dateOfBirth/breed it mapped).
Both kinds of evidence, or neither, give `unsure`: a person decides.

CONFIDENCE (used by the hybrid arm, which asks the model only when this is below HYBRID_CONFIDENCE):
  0.9 / 0.8  four or more / exactly three classes found, every labelled row recognised
  0.5        a counts table whose rows or columns include a label the word table does not know ("Suckers"), or where
             the count column cannot be told from the others: the numbers would be incomplete, so ask the model
  0.95       clear per-pig evidence and no counts evidence
  0.7        no evidence for either (probably neither: asking the model rarely helps, but the hybrid still asks)
  0.4        evidence for both
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

from .counts_classes import CLASSES, TOTAL, class_of_label
from .counts_dates import find_dates
from .counts_extract import Grid, extract, parse_count

HYBRID_CONFIDENCE = 0.8

TITLE_WORDS = {"stock", "return", "returns", "report", "inventory", "count", "record", "summary", "herd", "weekly", "monthly",
               "livestock", "feed", "register", "log", "sheet"}
SEX_WORDS = {"m", "f", "male", "female", "sow", "boar", "gilt", "barrow", "hog", "castrate", "entire", "man", "woman", "mâle"}
ROLE_PATTERNS = [        # order matters: the first that matches names the column
    ("closing", r"clos|current|balance c|end of|\bnow\b|as at"),
    ("opening", r"open|begin|brought|start of|b/f"),
    ("deaths", r"mortal|death|dead|loss|died"),
    ("sales", r"sale|sold|sell"),
    ("transfer_plus", r"(transfer|trf)\s*\+|^\s*\+|\badd\b|\bin\b|received|born|bought|purchas"),
    ("transfer_minus", r"(transfer|trf)\s*[-–]|^\s*[-–]\s*$|\bless\b|\bout\b"),
]
ROLE_KEY = {"opening": "opening_col", "transfer_plus": "plus_col", "transfer_minus": "minus_col", "deaths": "deaths_col",
            "sales": "sales_col", "closing": "closing_col"}
COUNT_HEADER = re.compile(r"^(count|number|no\.?|qty|quantity|total|pigs|head|num|number of pigs)$", re.I)


@dataclass
class Route:
    route: str
    confidence: float
    reasons: list[str] = field(default_factory=list)
    layout: dict | None = None


def is_date_cell(text: str) -> bool:
    t = text.strip()
    found = find_dates(t)
    return len(found) == 1 and found[0].text == t


def _class_cells(grid: Grid) -> list[tuple[int, int, str]]:
    out = []
    for r, row in enumerate(grid.rows):
        for c, v in enumerate(row):
            if v.strip():
                cls = class_of_label(v)
                if cls in CLASSES:
                    out.append((r, c, cls))
    return out


def _numeric_cols(grid: Grid, rows: list[int], skip: set[int]) -> list[int]:
    cols = []
    for c in range(grid.width):
        if c in skip:
            continue
        vals = [grid.cell(r, c) for r in rows if grid.cell(r, c)]
        if vals and sum(parse_count(v) is not None for v in vals) / len(vals) >= 0.6:
            cols.append(c)
    return cols


def _htext(grid: Grid, header_rows: list[int], c: int) -> str:
    return " ".join(grid.cell(r, c) for r in header_rows if grid.cell(r, c)).strip()


def _roles(grid: Grid, header_rows: list[int], lab: int, cols: list[int]) -> dict[int, str]:
    texts = {c: _htext(grid, header_rows, c) for c in range(grid.width)}
    for c in cols:
        t = texts[c]
        if re.fullmatch(r"[+\-–]", t) and c > 0:                       # "Transfer" then "+" and "-" underneath
            texts[c] = re.sub(r"[+\-–]", "", texts[c - 1]).strip() + " " + t
        elif COUNT_HEADER.match(t) and c > 0 and texts[c - 1]:           # "OPENING STOCK" then "No" in the next column
            texts[c] = texts[c - 1] + " " + t
    roles = {}
    for c in cols:
        low = texts[c].lower()
        for role, pat in ROLE_PATTERNS:
            if re.search(pat, low) and role not in roles.values():
                roles[c] = role
                break
    return roles


def guess_farm(grid: Grid, top_rows: list[int]) -> str | None:
    for r in top_rows:
        cells = [v.strip() for v in grid.rows[r] if v.strip()]
        if len(cells) == 2 and re.fullmatch(r"farm( name)?:?", cells[0], re.I):
            return cells[1]
        if len(cells) == 1:
            t = cells[0]
            words = {w.lower() for w in re.findall(r"[A-Za-z]+", t)}
            if re.search(r"[A-Za-z]{3}", t) and not find_dates(t) and not (words & TITLE_WORDS) and class_of_label(t) is None \
                    and not re.match(r"(period|date|as at|week)", t, re.I):
                return t
    return None


def guess_date_cell(grid: Grid, top_rows: list[int]) -> str | None:
    best = None
    for r in top_rows:
        for v in grid.rows[r]:
            if v.strip() and find_dates(v):
                if re.search(r"period|as at|date|week|stock", v, re.I):
                    return v.strip()
                best = best or v.strip()
    return best


def detect_layout(grid: Grid) -> tuple[dict | None, float, list[str]]:
    """The counts layout this file seems to have, a confidence, and the reasons. (None, 0, reasons) if it is not one."""
    cells = _class_cells(grid)
    reasons: list[str] = []
    if len({cls for _, _, cls in cells}) < 3:
        return None, 0.0, [f"only {len({cls for _, _, cls in cells})} different class words found"]
    by_col: dict[int, list[tuple[int, str]]] = {}
    by_row: dict[int, list[tuple[int, str]]] = {}
    for r, c, cls in cells:
        by_col.setdefault(c, []).append((r, cls))
        by_row.setdefault(r, []).append((c, cls))

    def distinct(lst):
        return len({cls for _, cls in lst})

    best_col = max(by_col, key=lambda c: distinct(by_col[c]))
    best_row = max(by_row, key=lambda r: distinct(by_row[r]))
    n_col, n_row = distinct(by_col[best_col]), distinct(by_row[best_row])
    if max(n_col, n_row) < 3:
        return None, 0.0, ["class words are scattered, not in one row or column"]
    if n_col >= n_row:
        return _rows_layout(grid, best_col, by_col[best_col])
    return _columns_layout(grid, best_row, by_row[best_row])


def _rows_layout(grid: Grid, lab: int, hits: list[tuple[int, str]]) -> tuple[dict | None, float, list[str]]:
    reasons = []
    hit_rows = sorted(r for r, _ in hits)
    n_dist = len({cls for _, cls in hits})
    first, last = hit_rows[0], hit_rows[-1]
    # a class named more than once: only a long (dated) table may do that
    date_col = None
    if len(hits) > n_dist:
        for c in range(grid.width):
            dates = [grid.cell(r, c) for r in hit_rows if is_date_cell(grid.cell(r, c))]
            if len(dates) >= 0.8 * len(hit_rows) and len(set(dates)) * n_dist >= 0.7 * len(hit_rows) and len(set(dates)) >= 2:
                date_col = c
                break
        if date_col is None:
            return None, 0.0, [f"class words repeat down the column ({len(hits)} cells, {n_dist} classes): per-pig or ledger, not a counts table"]
        reasons.append(f"long table: one block of classes per date (column {date_col})")
    block_rows = [r for r in range(first, last + 1)]
    labels: dict[str, str] = {}
    unknown = []
    for r in range(first, last + 3):
        t = grid.cell(r, lab)
        if not t:
            continue
        cls = class_of_label(t)
        if cls in CLASSES or cls == TOTAL:
            labels[t] = cls
        elif r <= last + 1 and any(parse_count(grid.cell(r, c)) not in (None,) and grid.cell(r, c) for c in range(grid.width) if c != lab):
            unknown.append(t)
    top_rows = [r for r in grid.nonblank_rows() if r < first]
    header_rows = [r for r in top_rows if r >= first - 3]
    class_or_total_rows = [r for r in range(first, last + 3) if class_of_label(grid.cell(r, lab) or "-") in CLASSES + (TOTAL,)]
    skip = {lab} | ({date_col} if date_col is not None else set())
    num_cols = _numeric_cols(grid, class_or_total_rows, skip)
    roles = _roles(grid, header_rows, lab, num_cols)
    layout: dict = {"orientation": "rows", "label_col": lab, "labels": labels}
    conf = 0.9 if n_dist >= 4 else 0.8
    if date_col is not None:
        layout["orientation"], layout["date_col"] = "tidy", date_col
    for c, role in roles.items():
        layout[ROLE_KEY[role]] = c
    if "closing" not in roles.values():
        # a count table with no "closing" header: take the only numeric column without another role
        free = [c for c in num_cols if c not in roles]
        if len(free) == 1 and not roles:
            layout["closing_col"] = free[0]
            layout["orientation"] = "tidy"
            reasons.append("one count column, taken as the current count")
        elif len(free) == 1 and roles:
            layout["closing_col"] = free[0]
            conf = min(conf, 0.5)
            reasons.append("no 'closing' header: the one column without a role is guessed")
        else:
            return None, 0.0, reasons + ["no column could be named as the current count"]
    if unknown:
        conf = min(conf, 0.5)
        reasons.append(f"rows with numbers but no known class word: {unknown[:3]}")
    free_numeric = [c for c in num_cols if c not in roles and c != layout.get("closing_col")]
    if free_numeric and roles:
        conf = min(conf, 0.7)
        reasons.append("a numeric column without a recognised header")
    layout["farm_name"] = guess_farm(grid, top_rows)
    layout["date_text"] = None if date_col is not None else guess_date_cell(grid, top_rows)
    reasons.append(f"{n_dist} classes as rows in column {lab}; labelled rows all known" if not unknown else f"{n_dist} known classes as rows")
    return layout, conf, reasons


def _columns_layout(grid: Grid, hr: int, hits: list[tuple[int, str]]) -> tuple[dict | None, float, list[str]]:
    if len(hits) > len({cls for _, cls in hits}):
        return None, 0.0, ["a class word appears twice in the header row"]
    n_dist = len(hits)
    labels: dict[str, str] = {}
    date_col, unknown = None, []
    data_rows = [r for r in range(hr + 1, len(grid.rows)) if any(grid.cell(r, c) for c, _ in hits)]
    for c in range(grid.width):
        h = grid.cell(hr, c)
        if not h:
            continue
        cls = class_of_label(h)
        if cls in CLASSES or cls == TOTAL:
            labels[h] = cls
        elif re.search(r"date|as at|week|period|day", h, re.I) or (data_rows and sum(is_date_cell(grid.cell(r, c)) for r in data_rows) >= 0.8 * len(data_rows)):
            date_col = c
        elif re.fullmatch(r"farm( name)?", h, re.I):
            pass
        elif any(parse_count(grid.cell(r, c)) not in (None, 0) for r in data_rows):
            unknown.append(h)
    if not data_rows:
        return None, 0.0, ["class headers but no rows of numbers below"]
    layout = {"orientation": "columns", "header_row": hr, "labels": labels, "date_col": date_col}
    conf = 0.9 if n_dist >= 4 else 0.8
    if unknown:
        conf = min(conf, 0.5)
    top_rows = [r for r in grid.nonblank_rows() if r < hr]
    layout["farm_name"] = guess_farm(grid, top_rows)
    if layout["farm_name"] is None:
        for c in range(grid.width):
            if re.fullmatch(r"farm( name)?", grid.cell(hr, c), re.I) and data_rows:
                layout["farm_name"] = grid.cell(data_rows[0], c) or None
    layout["date_text"] = None if date_col is not None else guess_date_cell(grid, top_rows)
    return layout, conf, [f"{n_dist} classes as columns in row {hr}" + (f"; unknown numeric columns {unknown[:3]}" if unknown else "")]


# ---------------------------------------------------------------------------------------------
# per-pig evidence
# ---------------------------------------------------------------------------------------------
def pig_evidence(grid: Grid, hint: dict | None = None) -> tuple[int, list[str]]:
    """Points for 'one row per pig' and the reasons. `hint` = {"tagId": bool, "sex": bool, "dateOfBirth": bool, "breed": bool}
    from the importer's suggest op (what its header rules found), or None."""
    rows = grid.nonblank_rows()
    if len(rows) < 3:
        return 0, ["fewer than 3 non-empty lines"]
    head_r = max(rows[:4], key=lambda r: sum(bool(v.strip()) for v in grid.rows[r]))
    data = [r for r in rows if r > head_r]
    if len(data) < 3:
        return 0, ["fewer than 3 data rows"]
    pts, why = 0, []
    id_col = None
    for c in range(grid.width):
        vals = [grid.cell(r, c) for r in data if grid.cell(r, c)]
        if len(vals) >= 0.9 * len(data) and len(set(vals)) == len(vals) and not any(is_date_cell(v) for v in vals):
            head = grid.cell(head_r, c)
            tagish = all(re.search(r"[A-Za-z]", v) and re.search(r"\d", v) for v in vals)
            if tagish or re.search(r"tag|pig|id\b|ear|#|no\b|number", head, re.I) and not COUNT_HEADER.match(head):
                id_col = c
                break
    if id_col is not None:
        pts += 1
        why.append(f"unique ID-like values in column {id_col}")
    for c in range(grid.width):
        vals = {grid.cell(r, c).lower() for r in data if grid.cell(r, c)}
        if vals and len(vals) <= 8 and vals <= SEX_WORDS and len(data) >= 3:
            pts += 1
            why.append(f"sex-like words in column {c}")
            break
        if re.search(r"\b(sex|gender)\b", grid.cell(head_r, c), re.I):
            pts += 1
            why.append(f"header says sex/gender (column {c})")
            break
    for c in range(grid.width):
        vals = [grid.cell(r, c) for r in data if grid.cell(r, c)]
        if len(vals) >= 3 and sum(is_date_cell(v) for v in vals) >= 0.7 * len(vals):
            pts += 1
            why.append(f"a date-like column (column {c})")
            break
    if any(re.search(r"breed|genotype", grid.cell(head_r, c), re.I) for c in range(grid.width)):
        pts += 1
        why.append("a breed-like header")
    if hint:
        found = [k for k in ("tagId", "sex", "dateOfBirth", "breed") if hint.get(k)]
        if len(found) >= 2 and hint.get("tagId"):
            pts += 1
            why.append(f"the importer's own header rules found {found}")
    return pts, why


def route_rules(grid: Grid, hint: dict | None = None) -> Route:
    layout, conf, why = detect_layout(grid)
    counts_ok = False
    if layout is not None:
        snap = extract(grid, layout)
        counts_ok = len(snap.closing) >= 3
        if not counts_ok:
            why = why + [f"but only {len(snap.closing)} class counts could be read"]
    pts, pig_why = pig_evidence(grid, hint)
    pig_ok = pts >= 3
    nonblank = [v for row in grid.rows for v in row if v.strip()]
    share = sum(parse_count(v) is not None for v in nonblank) / max(1, len(nonblank))
    facts = [f"numeric cells {share:.0%}"]
    if counts_ok and not pig_ok:
        return Route("herd_counts", conf, facts + why, layout)
    if pig_ok and not counts_ok:
        return Route("pig_records", 0.95, facts + pig_why)
    if pig_ok and counts_ok:
        return Route("unsure", 0.4, facts + ["evidence for both a counts table and a pig list"] + why + pig_why)
    return Route("unsure", 0.7, facts + ["no clear evidence for either"] + why[:1] + pig_why[:1])
