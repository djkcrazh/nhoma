"""The herd-counts corpus: about 40 count-table CSVs, plus the hard negatives and look-alikes for the routing test.

EVERYTHING IS MADE BY CODE from a seed (`SEED`), so the files rebuild byte for byte; `tests/test_counts_corpus.py`
proves the committed files are current. The numbers, labels, dates and the answer key come from code. A model never
invents an answer.

THE MIX (owner's decision; the exact numbers are mine):

    tier A  16 files  (40%)  look EXACTLY like the real weekly report (7 columns, 12 rows). Only the farm name,
                             the period text (any supported date style, two-digit years, ranges), the numbers,
                             the encoding/delimiter and trailing blank lines vary.
    tier B  12 files  (30%)  pretty close: classes are still rows, but the rows, the row names and the column
                             names differ (fewer/more classes, Gilts, Barrows, "Suckers", "Porkers", other titles,
                             other date lines, a Notes column, an S/N column).
    tier C  12 files  (30%)  a little different: 8 WIDE tables (class names are the column headers; 4 with one row,
                             4 with one row per date; maybe a Date, Farm and Total column) and 4 other shapes
                             (3 tidy Class,Count tables and 1 long Date,Class,Count table).

    injected inconsistencies: 8 of the 40 (20%): 3 in A, 3 in B, 2 in C (a Totals figure that is not the sum,
        a closing figure that is not opening + in - out - deaths - sales, a "weekly" period that is not 7 days).
    no date at all: 4 files (A14, B07, C00, C06).

ROUTING SET (`routing_items`): the 106 per-pig files of the existing corpus (read-only, route pig_records) + the 40
count files (herd_counts) + 10 hard negatives (unsure) + 6 look-alikes (3 pig_records, 3 herd_counts), each
documented in HARD_NEGATIVES / LOOKALIKES below.
"""
from __future__ import annotations

import csv
import datetime
import hashlib
import io
import json
import random
from dataclasses import dataclass, field
from pathlib import Path

from .counts_classes import CLASSES, TOTAL
from .counts_dates import MONTH_FULL, is_order_sensitive, read_dates

SEED = 2026
DEFAULT_DIR = Path(__file__).resolve().parents[1] / "corpus_counts"
PIG_CORPUS_DIR = Path(__file__).resolve().parents[1] / "corpus"


def split_of(case_id: str) -> str:
    """The same hash split as the per-pig corpus: stable, 70% dev / 30% test, independent of position."""
    return "dev" if int(hashlib.sha1(case_id.encode()).hexdigest(), 16) % 10 < 7 else "test"


FARMS = ["NINGO - PRAMPRAM FARMS LTD", "Akosombo Ridge Farms", "Kwahu Hills Piggery", "Adom Nyame Farm", "Tema Fresh Pork Ltd",
         "Obuasi Golden Pigs", "Dodowa Pig Farm", "Asante–Bekwai Farms", "Ho Volta Piggery", "Ada Foah Farm",
         "Kumasi Greens Farm Ltd", "Sunyani Farmers’ Co-op", "Tamale Savannah Piggery", "Cape Coast Pork Farm",
         "Koforidua Hilltop Farm", "Winneba Bay Pigs", "Techiman Valley Farm", "Bolgatanga Pig Hub", "Aflao Border Farm", "Sefwi Wiawso Piggery"]

# -------------------------------------------------------------------------------------------------
# label pools: what a farm may call each class. Whether the RULES know a word is decided by LEXICON, not here.
# -------------------------------------------------------------------------------------------------
LABEL_POOL = {
    "boar": ["Boars", "Boar", "Breeding boars", "Boar (stud)"],
    "sow": ["Sows", "Sow (breeding)", "Breeding sows", "Sows (in-pig)"],
    "gilt": ["Gilts", "Gilt", "Maiden gilts"],
    "barrow": ["Barrows", "Barrow"],
    "piglet": ["Piglets", "Piglet", "Suckers", "Suckling piglets", "Sucklers"],
    "weaner": ["Weaners", "Weaner pigs", "Weaners (post-weaning)", "Nursery pigs"],
    "grower": ["Growers", "Grower pigs", "Growing pigs"],
    "finisher": ["Finishers", "Finisher pigs", "Porkers", "Baconers", "Fatteners"],
}
STANDARD = {"boar": "Boars", "sow": "Sows", "gilt": "Gilts", "barrow": "Barrows", "piglet": "Piglets", "weaner": "Weaners",
            "grower": "Growers", "finisher": "Finishers"}
TOTAL_LABELS = ["Total", "TOTAL", "Total pigs", "TOTAL PIGS ON FARM", "Grand total"]
OPENING_NAMES = ["OPENING", "Opening stock", "Opening balance", "Start of week", "Brought forward"]
PLUS_NAMES = ["Add", "Born/Bought", "Received", "In"]
MINUS_NAMES = ["Less", "Transferred out", "Out"]
DEATH_NAMES = ["Deaths", "Mortality", "Dead"]
SALES_NAMES = ["Sold", "Sales", "Sold/Slaughtered"]
CLOSING_NAMES = ["CLOSING", "Closing stock", "Closing balance", "Closing count", "End of week"]

OPENING_RANGE = {"boar": (1, 6), "sow": (8, 45), "gilt": (2, 14), "barrow": (1, 8), "piglet": (15, 120),
                 "weaner": (20, 160), "grower": (10, 120), "finisher": (0, 100)}


# -------------------------------------------------------------------------------------------------
# the data model
# -------------------------------------------------------------------------------------------------
@dataclass
class CountsCase:
    id: str
    tier: str                    # "A" "B" "C" | "negative" | "lookalike"
    route: str                   # "herd_counts" | "pig_records" | "unsure"
    split: str
    tags: list[str]
    encoding: str
    delimiter: str
    csv_bytes: bytes
    truth: dict                  # herd_counts: the full answer key; others: {"note": why}


# -------------------------------------------------------------------------------------------------
# small helpers
# -------------------------------------------------------------------------------------------------
def fmt_date(d: datetime.date, fmt: str, rng: random.Random | None = None) -> str:
    mon_full = MONTH_FULL[d.month - 1]
    return {
        "iso": f"{d.year:04d}-{d.month:02d}-{d.day:02d}",
        "dd/MM/yyyy": f"{d.day:02d}/{d.month:02d}/{d.year}",
        "MM/dd/yyyy": f"{d.month:02d}/{d.day:02d}/{d.year}",
        "dd.MM.yyyy": f"{d.day:02d}.{d.month:02d}.{d.year}",
        "dd-MM-yyyy": f"{d.day:02d}-{d.month:02d}-{d.year}",
        "dd/MM/yy": f"{d.day:02d}/{d.month:02d}/{d.year % 100:02d}",
        "MM/dd/yy": f"{d.month:02d}/{d.day:02d}/{d.year % 100:02d}",
        "dd-MMM-yy": f"{d.day:02d}-{mon_full[:3]}-{d.year % 100:02d}",
        "d MMM yyyy": f"{d.day} {mon_full if (rng and rng.random() < 0.5) else mon_full[:3]} {d.year}",
        "yyyy/MM/dd": f"{d.year}/{d.month:02d}/{d.day:02d}",
    }[fmt]


def pick_weighted(rng: random.Random, items: list[tuple[str, float]]) -> str:
    total = sum(w for _, w in items)
    x = rng.random() * total
    for item, w in items:
        x -= w
        if x <= 0:
            return item
    return items[-1][0]


def random_monday(rng: random.Random) -> datetime.date:
    first = datetime.date(2025, 9, 1)                            # a Monday
    return first + datetime.timedelta(weeks=rng.randint(0, 43))   # last week ends 2026-06-28


def make_herd(rng: random.Random, classes: list[str], flows: bool = True) -> dict[str, dict[str, int]]:
    """Per class: opening, plus, minus, deaths, sales, closing (closing = opening + plus - minus - deaths - sales >= 0)."""
    herd = {}
    for cls in classes:
        lo, hi = OPENING_RANGE[cls]
        opening = 0 if (cls == "finisher" and rng.random() < 0.2) else rng.randint(lo, hi)
        plus = minus = deaths = sales = 0
        if flows:
            if rng.random() < (0.6 if cls == "piglet" else 0.3):
                plus = rng.randint(1, 15 if cls == "piglet" else 4)
            avail = opening + plus
            if avail and rng.random() < 0.2:
                minus = rng.randint(1, max(1, avail // 4))
            avail -= minus
            if avail and rng.random() < 0.25:
                deaths = rng.randint(1, min(3, avail))
            avail -= deaths
            if avail and cls not in ("boar", "sow") and rng.random() < 0.2:
                sales = rng.randint(1, max(1, avail // 4))
        herd[cls] = {"opening": opening, "transfer_plus": plus, "transfer_minus": minus, "deaths": deaths, "sales": sales,
                     "closing": opening + plus - minus - deaths - sales}
    return herd


def render_csv(rng: random.Random, grid: list[list[str]], *, delimiter: str, encoding: str, pad: bool, trailing_blank: int,
               newline: str) -> bytes:
    width = max((len(r) for r in grid), default=0)
    rows = [r + [""] * (width - len(r)) if pad else list(r) for r in grid]
    buf = io.StringIO(newline="")
    w = csv.writer(buf, delimiter=delimiter, lineterminator=newline)
    for r in rows:
        w.writerow(r)
    for _ in range(trailing_blank):
        w.writerow([""] * width if pad else [])
    text = buf.getvalue()
    if encoding == "utf-8-sig":
        return b"\xef\xbb\xbf" + text.encode("utf-8")
    return text.encode(encoding)


def file_style(rng: random.Random) -> dict:
    """How the file was exported: encoding, delimiter, padding, trailing blank lines, line ending."""
    return {
        "encoding": pick_weighted(rng, [("utf-8", 5), ("utf-8-sig", 3), ("cp1252", 2)]),
        "delimiter": pick_weighted(rng, [(",", 8), (";", 1.5), ("\t", 0.5)]),
        "pad": rng.random() < 0.7,
        "trailing_blank": rng.choice([0, 0, 1, 2]),
        "newline": rng.choice(["\r\n", "\n"]),
    }


def zero_cell(style: str) -> str:
    return {"blank": "", "0": "0", "dash": "-"}[style]


def cell(n: int, zero: str) -> str:
    return zero_cell(zero) if n == 0 else str(n)


def date_info(date_text: str | None, fmt: str | None, order: str | None) -> dict:
    """The truth about a date: read it with the order the farm really uses (never the code's guess)."""
    if not date_text:
        return {"text": None, "format": None, "as_of": None, "period": None, "order": None, "needs_confirmation": False}
    rd = read_dates(date_text, order)
    assert rd.as_of, date_text
    return {"text": date_text, "format": fmt, "as_of": rd.as_of.isoformat(),
            "period": [rd.period[0].isoformat(), rd.period[1].isoformat()] if rd.period else None,
            "order": order if rd.needs_confirmation else None, "needs_confirmation": rd.needs_confirmation}


def true_order(fmt: str | None) -> str | None:
    if fmt is None or not is_order_sensitive(fmt):
        return None
    return "month" if fmt.startswith("MM") else "day"


# -------------------------------------------------------------------------------------------------
# "classes as rows" tables (tiers A and B, and two look-alikes)
# -------------------------------------------------------------------------------------------------
def rows_table(*, title_rows: list[list[str]], header_rows: list[list[str]], label_col: int, cols: dict[str, int],
               items: list[tuple[str, str, dict[str, int]]], total_label: str | None, zero: str, total_zero: str,
               width: int, printed_totals: dict[str, int] | None = None, notes: dict[str, str] | None = None,
               notes_col: int | None = None, serial_col: int | None = None, trailing_rows: list[list[str]] | None = None,
               total_blank_measures: tuple[str, ...] = ()) -> tuple[list[list[str]], dict[str, int]]:
    """Lay out title lines, header lines, one row per class and an optional totals row. Returns (grid, totals)."""
    grid = [list(r) for r in title_rows] + [list(r) for r in header_rows]
    for k, (label, cls, vals) in enumerate(items, 1):
        row = [""] * width
        row[label_col] = label
        if serial_col is not None:
            row[serial_col] = str(k)
        for m, c in cols.items():
            row[c] = cell(vals.get(m, 0), zero if m != "closing" or zero != "blank" else "0")
        if notes_col is not None and notes and cls in notes:
            row[notes_col] = notes[cls]
        grid.append(row)
    totals = {m: sum(v.get(m, 0) for _, _, v in items) for m in cols}
    if printed_totals:
        totals.update(printed_totals)
    if total_label:
        row = [""] * width
        row[label_col] = total_label
        for m, c in cols.items():
            row[c] = "" if (totals[m] == 0 and (total_zero == "blank" or m in total_blank_measures)) else str(totals[m])
        grid.append(row)
    for r in trailing_rows or []:
        grid.append(r)
    return grid, totals


def rows_layout(cols: dict[str, int], label_col: int, labels: dict[str, str], date_text: str | None, farm: str | None) -> dict:
    key = {"opening": "opening_col", "transfer_plus": "plus_col", "transfer_minus": "minus_col", "deaths": "deaths_col",
           "sales": "sales_col", "closing": "closing_col"}
    lay = {"orientation": "rows", "label_col": label_col, "labels": labels, "date_text": date_text, "farm_name": farm}
    for m, c in cols.items():
        lay[key[m]] = c
    return lay


def tamper(rng: random.Random, kind: str, items: list[tuple[str, str, dict[str, int]]], cols: dict[str, int], with_total: bool):
    """Apply an injected inconsistency. Returns (items, printed_totals_override, expected_issues)."""
    items = [(l, c, dict(v)) for l, c, v in items]
    if kind == "closing":
        k = rng.randrange(len(items))
        label, cls, v = items[k]
        v["closing"] = v["closing"] + rng.choice([1, 2, 3, 5]) if v["closing"] < 3 or rng.random() < 0.5 else v["closing"] - rng.choice([1, 2])
        return items, None, [["closing_mismatch", cls]]
    if kind == "total":
        meas = rng.choice([m for m in ("opening", "closing", "deaths", "transfer_plus") if m in cols] or ["closing"])
        true_total = sum(v.get(meas, 0) for _, _, v in items)
        return items, {meas: true_total + rng.choice([1, 2, 4, 7])}, [["total_mismatch", meas]]
    raise ValueError(kind)


FULL_MEASURES = ("opening", "transfer_plus", "transfer_minus", "deaths", "sales", "closing")


def _truth_common(case_id, tier, layout_name, style, farm, dinfo, items, cols, labels, layout, issues, injected, tags,
                  totals, extra=None) -> dict:
    measures = {m: {cls: v.get(m, 0) for _, cls, v in items} for m in cols}
    t = {
        "id": case_id, "tier": tier, "route": "herd_counts", "layout_name": layout_name, "tags": tags,
        "encoding": style["encoding"], "delimiter": style["delimiter"], "farm_name": farm, "date": dinfo,
        "closing": measures.get("closing", {}), "measures": measures, "reported_totals": totals,
        "labels": labels, "layout": layout, "issues": issues, "injected": injected,
    }
    if extra:
        t.update(extra)
    return t


# ------------------------------ tier A -----------------------------------------------------------
A_PLAN = {"inject": {2: "closing", 7: "total", 12: "period"}, "nodate": {14}}
A_DATE_FORMATS = [("dd/MM/yy", 40), ("dd/MM/yyyy", 18), ("d MMM yyyy", 12), ("dd-MMM-yy", 8), ("iso", 8), ("dd.MM.yyyy", 4), ("MM/dd/yy", 10)]


def build_a(i: int, seed: int = SEED) -> CountsCase:
    case_id = f"count-a-{i + 1:02d}"
    rng = random.Random(f"{seed}:{case_id}")
    style = file_style(rng)
    farm = FARMS[0] if i == 0 else rng.choice(FARMS)
    classes = ["boar", "sow", "piglet", "weaner", "grower", "finisher"]
    herd = make_herd(rng, classes)
    if i == 0:                                         # the real report, number for number
        herd = {c: {"opening": o, "transfer_plus": p, "transfer_minus": 0, "deaths": 0, "sales": 0, "closing": o + p}
                for c, o, p in [("boar", 2, 0), ("sow", 16, 0), ("piglet", 71, 7), ("weaner", 146, 0), ("grower", 15, 0), ("finisher", 0, 0)]}
    inject = A_PLAN["inject"].get(i)
    nodate = i in A_PLAN["nodate"]
    fmt = "dd/MM/yy" if i == 0 else pick_weighted(rng, A_DATE_FORMATS)
    start = datetime.date(2026, 6, 1) if i == 0 else random_monday(rng)
    days = {"period": rng.choice([7, 8, 5, 13])}.get(inject, 6)
    end = start + datetime.timedelta(days=days)
    if nodate:
        date_cell = "PERIOD:"
        dinfo = date_info(None, None, None)
    else:
        text = f"{fmt_date(start, fmt, rng)} - {fmt_date(end, fmt, rng)}"
        date_cell = "PERIOD: " + text
        dinfo = date_info(date_cell, fmt, true_order(fmt))
    items = [(STANDARD[c], c, herd[c]) for c in classes]
    cols = {"opening": 1, "transfer_plus": 2, "transfer_minus": 3, "deaths": 4, "sales": 5, "closing": 6}
    override, issues = None, []
    if inject in ("closing", "total"):
        items, override, issues = tamper(rng, inject, items, cols, True)
    if inject == "period":
        issues = [["period_not_7_days", "period"]]
    title = [[farm], ["WEEKLY PIGGERY STOCK RETURNS"], [date_cell]]
    header = [["OPENING STOCK", "No", "Transfer", "", "MORTALITY", "SALES", "CLOSING STOCK"], ["", "", "+", "-", "", "", ""]]
    grid, totals = rows_table(title_rows=title, header_rows=header, label_col=0, cols=cols, items=items, total_label="Totals",
                              zero="blank", total_zero="0", width=7, printed_totals=override, total_blank_measures=("sales",))
    labels = {**{lab: cls for lab, cls, _ in items}, "Totals": TOTAL}
    layout = rows_layout(cols, 0, labels, None if nodate else date_cell, farm)
    tags = ["tier:A", f"date:{fmt}" if not nodate else "nodate", f"enc:{style['encoding']}", f"delim:{style['delimiter']!r}"]
    if inject:
        tags.append(f"inject:{inject}")
    truth = _truth_common(case_id, "A", "weekly_report", style, farm, dinfo, items, cols, labels, layout, issues, bool(inject), tags, totals)
    return CountsCase(case_id, "A", "herd_counts", split_of(case_id), tags, style["encoding"], style["delimiter"],
                      render_csv(rng, grid, **style), truth)


# ------------------------------ tier B -----------------------------------------------------------
B_PLAN = {"inject": {1: "closing", 5: "total", 9: "closing"}, "nodate": {7}, "notes": {3, 8, 10}, "serial": {2, 6}, "dash": {4, 9}}
B_TITLES = ["HERD INVENTORY", "MONTHLY STOCK TAKE", "LIVESTOCK COUNT - PIGS", "Pig stock record", "Weekly pig count"]
B_HEADS = ["Class", "Category", "Type of pig", "", "Pig class"]
B_NOTES = ["2 sold to Mr Mensah", "moved 5 to pen 7", "3 weighed 40kg", "pen 4 and 5", "1 died, 2 sick", "treated 6"]
B_DATE_LINES = ["As at: {a}", "Date: {a}", "Week ending {a}", "Period: {r0} to {a}", "{r0} - {a}", "STOCK AS AT {a}"]
B_DATE_FORMATS = [("dd/MM/yyyy", 25), ("d MMM yyyy", 25), ("iso", 15), ("dd-MM-yyyy", 10), ("dd/MM/yy", 10), ("dd-MMM-yy", 8), ("MM/dd/yyyy", 7)]


def build_b(i: int, seed: int = SEED) -> CountsCase:
    case_id = f"count-b-{i + 1:02d}"
    rng = random.Random(f"{seed}:{case_id}")
    style = file_style(rng)
    farm = rng.choice(FARMS)
    inject = B_PLAN["inject"].get(i)
    nodate = i in B_PLAN["nodate"]
    k = rng.randint(4, 7)
    classes = ["sow"] + rng.sample([c for c in CLASSES if c != "sow"], k - 1)
    classes.sort(key=CLASSES.index)
    labels_by_class = {c: rng.choice(LABEL_POOL[c]) for c in classes}
    herd = make_herd(rng, classes)
    meas = list(FULL_MEASURES) if inject == "closing" else ["opening"] + rng.sample(["transfer_plus", "transfer_minus", "deaths", "sales"], rng.randint(1, 4)) + ["closing"]
    if inject == "closing":
        meas = list(FULL_MEASURES)
    meas.sort(key=FULL_MEASURES.index)
    for cls in classes:                                # an absent flow column means no flow was recorded
        for m in FULL_MEASURES:
            if m not in meas and m != "closing":
                herd[cls][m] = 0
        h = herd[cls]
        h["closing"] = h["opening"] + h["transfer_plus"] - h["transfer_minus"] - h["deaths"] - h["sales"]
    names = {"opening": rng.choice(OPENING_NAMES), "transfer_plus": rng.choice(PLUS_NAMES), "transfer_minus": rng.choice(MINUS_NAMES),
             "deaths": rng.choice(DEATH_NAMES), "sales": rng.choice(SALES_NAMES), "closing": rng.choice(CLOSING_NAMES)}
    serial = i in B_PLAN["serial"]
    label_col = 1 if serial else 0
    cols = {m: label_col + 1 + n for n, m in enumerate(meas)}
    width = label_col + 1 + len(meas)
    notes_col = None
    if i in B_PLAN["notes"]:
        notes_col = width
        width += 1
    zero = "dash" if i in B_PLAN["dash"] else rng.choice(["blank", "0"])
    fmt = pick_weighted(rng, B_DATE_FORMATS)
    end = random_monday(rng) + datetime.timedelta(days=6)
    start = end - datetime.timedelta(days=6)
    title = [[farm]]
    if rng.random() < 0.7:
        title.append([rng.choice(B_TITLES)])
    dinfo = date_info(None, None, None)
    date_cell = None
    if not nodate:
        line = rng.choice(B_DATE_LINES)
        date_cell = line.format(a=fmt_date(end, fmt, rng), r0=fmt_date(start, fmt, rng))
        title.append([date_cell])
        dinfo = date_info(date_cell, fmt, true_order(fmt))
    if rng.random() < 0.4:
        title.append([])
    header = [[""] * width]
    header[0][label_col] = rng.choice(B_HEADS)
    if serial:
        header[0][0] = "S/N"
    for m, c in cols.items():
        header[0][c] = names[m]
    if notes_col is not None:
        header[0][notes_col] = "Notes"
    items = [(labels_by_class[c], c, herd[c]) for c in classes]
    with_total = rng.random() < 0.85 or inject == "total"
    total_label = rng.choice(TOTAL_LABELS) if with_total else None
    override, issues = None, []
    if inject:
        items, override, issues = tamper(rng, inject, items, cols, with_total)
    notes = {c: rng.choice(B_NOTES) for c in classes if rng.random() < 0.5} if notes_col is not None else None
    grid, totals = rows_table(title_rows=title, header_rows=header, label_col=label_col, cols=cols, items=items, total_label=total_label,
                              zero=zero, total_zero="0", width=width, printed_totals=override, notes=notes, notes_col=notes_col,
                              serial_col=0 if serial else None)
    labels = {lab: cls for lab, cls, _ in items}
    if total_label:
        labels[total_label] = TOTAL
    layout = rows_layout(cols, label_col, labels, date_cell, farm)
    tags = ["tier:B", "nodate" if nodate else f"date:{fmt}", f"enc:{style['encoding']}", f"delim:{style['delimiter']!r}", f"zero:{zero}"]
    if serial:
        tags.append("serial_col")
    if notes_col is not None:
        tags.append("notes_col")
    if inject:
        tags.append(f"inject:{inject}")
    truth = _truth_common(case_id, "B", "rows_variant", style, farm, dinfo, items, cols, labels, layout, issues, bool(inject), tags, totals if with_total else {})
    return CountsCase(case_id, "B", "herd_counts", split_of(case_id), tags, style["encoding"], style["delimiter"],
                      render_csv(rng, grid, **style), truth)


# ------------------------------ tier C -----------------------------------------------------------
# one spec per file: shape, farm placement, date placement, total column/row, rows (dates), injection
C_SPECS = [
    {"shape": "wide", "farm": "col", "date": None, "total": False, "rows": 1},                           # C00 no date at all
    {"shape": "wide", "farm": "title", "date": "col", "total": True, "rows": 1},                         # C01
    {"shape": "wide", "farm": "title", "date": "col", "total": True, "rows": 1, "inject": "total"},      # C02
    {"shape": "wide", "farm": "title", "date": "col", "total": False, "rows": 4},                        # C03 ascending dates
    {"shape": "wide", "farm": "col", "date": "col", "total": True, "rows": 3, "desc": True},             # C04 newest first
    {"shape": "wide", "farm": "title", "date": "col", "total": False, "rows": 3, "month_first": True},   # C05 month-first dates
    {"shape": "wide", "farm": "title", "date": None, "total": False, "rows": 1},                         # C06 no date at all
    {"shape": "wide", "farm": "title", "date": "title", "total": True, "rows": 1},                       # C07 date in a title line
    {"shape": "tidy", "farm": "title", "date": "title", "total": False, "head": ["Class", "Count"]},     # C08
    {"shape": "tidy", "farm": "title", "date": "title", "total": True, "head": ["Class", "Number of pigs"], "inject": "total"},  # C09
    {"shape": "tidy", "farm": "kv", "date": "kv", "total": False, "head": ["Category", "Count"]},        # C10
    {"shape": "long", "farm": None, "date": "col", "total": False, "rows": 3},                           # C11
]
C_DATE_FORMATS = [("dd/MM/yyyy", 30), ("iso", 25), ("dd-MMM-yy", 15), ("d MMM yyyy", 20), ("dd/MM/yy", 10)]


def build_c(i: int, seed: int = SEED) -> CountsCase:
    spec = C_SPECS[i]
    case_id = f"count-c-{i + 1:02d}"
    rng = random.Random(f"{seed}:{case_id}")
    style = file_style(rng)
    farm = rng.choice(FARMS) if spec["farm"] else None
    k = rng.randint(4, 6)
    classes = sorted(rng.sample(list(CLASSES), k), key=CLASSES.index)
    std_share = rng.random() < 0.67
    label = {c: (STANDARD[c] if (std_share or rng.random() < 0.5) else rng.choice(LABEL_POOL[c])) for c in classes}
    fmt = "MM/dd/yyyy" if spec.get("month_first") else pick_weighted(rng, C_DATE_FORMATS)
    end = random_monday(rng) + datetime.timedelta(days=6)
    n_dates = spec.get("rows", 1)
    dates = [end - datetime.timedelta(weeks=n_dates - 1 - n) for n in range(n_dates)]        # ascending
    base = {c: make_herd(rng, [c], flows=False)[c]["closing"] for c in classes}
    snaps = []
    cur = dict(base)
    for n in range(n_dates):
        snaps.append(dict(cur))
        cur = {c: max(0, v + rng.randint(-3, 5)) for c, v in cur.items()}
    latest = snaps[-1]
    inject = spec.get("inject")
    shown_total_latest = sum(latest.values()) + (rng.choice([1, 2, 4, 7]) if inject else 0)
    issues = [["total_mismatch", "closing"]] if inject else []
    zero = "blank" if rng.random() < 0.5 else "0"
    total_name = rng.choice(["Total", "TOTAL", "Total pigs"])
    date_text = None
    dinfo = date_info(None, None, None)
    items = [(label[c], c, {"closing": latest[c]}) for c in classes]
    labels = {label[c]: c for c in classes}
    if spec["total"]:
        labels[total_name] = TOTAL
    grid: list[list[str]] = []
    layout: dict
    if spec["shape"] == "wide":
        header, farm_c, date_c = [], None, None
        if spec["farm"] == "col":
            farm_c = len(header)
            header.append("Farm")
        if spec["date"] == "col":
            date_c = len(header)
            header.append(rng.choice(["Date", "As at", "Week ending"]))
        first_class = len(header)
        header += [label[c] for c in classes]
        if spec["total"]:
            header.append(total_name)
        order = list(range(n_dates))
        if spec.get("desc"):
            order = order[::-1]
        title: list[list[str]] = []
        if spec["farm"] == "title":
            title.append([farm])
            if spec["date"] == "title":
                date_text = f"As at {fmt_date(end, fmt, rng)}"
                title.append([date_text])
            if rng.random() < 0.4:
                title.append([])
        elif spec["date"] == "title":
            raise AssertionError("not planned")
        grid = title + [header]
        header_row = len(title)
        date_cells = {}
        for n in order:
            row = [""] * len(header)
            if farm_c is not None:
                row[farm_c] = farm
            if date_c is not None:
                row[date_c] = fmt_date(dates[n], fmt, rng)
                date_cells[n] = row[date_c]
            for j, c in enumerate(classes):
                row[first_class + j] = cell(snaps[n][c], zero)
            if spec["total"]:
                tot = sum(snaps[n].values())
                if inject and n == n_dates - 1:
                    tot = shown_total_latest
                row[-1] = str(tot)
            grid.append(row)
        layout = {"orientation": "columns", "header_row": header_row, "date_col": date_c, "labels": labels,
                  "date_text": date_text, "farm_name": farm}
        if date_c is not None:
            date_text = date_cells[n_dates - 1]
            layout["date_text"] = None
        dinfo = date_info(date_text, fmt, true_order(fmt)) if date_text else dinfo
        if spec["date"] == "col":
            dinfo["text"] = date_cells[n_dates - 1]
        measures = {"closing": dict(latest)}
        totals = {"closing": shown_total_latest} if spec["total"] else {}
    elif spec["shape"] == "tidy":
        head = spec["head"]
        title = []
        if spec["farm"] == "title":
            title.append([farm])
        if spec["date"] == "title":
            date_text = rng.choice(["Date: {a}", "As at {a}", "Stock count on {a}"]).format(a=fmt_date(end, fmt, rng))
            title.append([date_text])
        if spec["farm"] == "kv":
            title.append(["Farm", farm])
        if spec["date"] == "kv":
            date_text = fmt_date(end, fmt, rng)
            title.append(["Date", date_text])
        if rng.random() < 0.4:
            title.append([])
        grid = title + [head] + [[label[c], cell(latest[c], zero)] for c in classes]
        if spec["total"]:
            grid.append([total_name, str(shown_total_latest)])
        layout = {"orientation": "tidy", "label_col": 0, "closing_col": 1, "labels": labels, "date_text": date_text, "farm_name": farm}
        dinfo = date_info(date_text, fmt, true_order(fmt))
        measures = {"closing": dict(latest)}
        totals = {"closing": shown_total_latest} if spec["total"] else {}
    else:                                                                  # long: Date,Class,Count
        grid = [["Date", "Class", "Count"]]
        for n in range(n_dates):
            for c in classes:
                grid.append([fmt_date(dates[n], fmt, rng), label[c], cell(snaps[n][c], zero)])
        layout = {"orientation": "tidy", "label_col": 1, "closing_col": 2, "date_col": 0, "labels": labels, "date_text": None, "farm_name": None}
        date_text = fmt_date(dates[-1], fmt, rng)
        dinfo = date_info(date_text, fmt, true_order(fmt))
        dinfo["text"] = grid[-1][0]
        measures = {"closing": dict(latest)}
        totals = {}
    tags = ["tier:C", spec["shape"], "nodate" if not dinfo["as_of"] else f"date:{fmt}", f"enc:{style['encoding']}", f"delim:{style['delimiter']!r}"]
    if spec["shape"] == "wide":
        tags.append(f"rows:{n_dates}")
    if inject:
        tags.append(f"inject:{inject}")
    truth = {
        "id": case_id, "tier": "C", "route": "herd_counts", "layout_name": spec["shape"], "tags": tags, "encoding": style["encoding"],
        "delimiter": style["delimiter"], "farm_name": farm, "date": dinfo, "closing": measures["closing"], "measures": measures,
        "reported_totals": totals, "labels": labels, "layout": layout, "issues": issues, "injected": bool(inject),
    }
    return CountsCase(case_id, "C", "herd_counts", split_of(case_id), tags, style["encoding"], style["delimiter"],
                      render_csv(rng, grid, **style), truth)


# ------------------------------ look-alikes and hard negatives -----------------------------------
def _simple(case_id: str, tier: str, route: str, note: str, grid: list[list[str]], seed: int, tags: list[str], truth_extra: dict | None = None,
            style_over: dict | None = None) -> CountsCase:
    rng = random.Random(f"{seed}:{case_id}")
    style = {**file_style(rng), **(style_over or {})}
    truth = {"id": case_id, "tier": tier, "route": route, "note": note, "tags": tags, "encoding": style["encoding"], "delimiter": style["delimiter"]}
    truth.update(truth_extra or {})
    return CountsCase(case_id, tier, route, split_of(case_id), tags, style["encoding"], style["delimiter"], render_csv(rng, grid, **style), truth)


def _rand_tag(rng, n):
    return f"GH-{n:04d}"


def build_lookalike(i: int, seed: int = SEED) -> CountsCase:
    case_id = f"look-{i + 1:02d}"
    rng = random.Random(f"{seed}:{case_id}:content")
    d0 = datetime.date(2025, 3, 3)
    if i == 0:   # per-pig file with a Class column of sow/gilt/boar/piglet words (a classification column, still one row per pig)
        cls_words = ["Sow", "Gilt", "Boar", "Piglet", "Weaner", "Grower", "Finisher", "Barrow"]
        grid = [["Tag", "Class", "DOB", "Breed", "Weight (kg)"]]
        for n in range(1, 16):
            dob = d0 + datetime.timedelta(days=rng.randint(0, 300))
            grid.append([_rand_tag(rng, n), rng.choice(cls_words), fmt_date(dob, "iso"), rng.choice(["Large White", "Landrace", "Duroc"]), str(rng.randint(8, 160))])
        return _simple(case_id, "lookalike", "pig_records", "per-pig file whose Class column holds class words (one row per pig)", grid, seed, ["classification_column"])
    if i == 1:   # a very small per-pig file
        grid = [["Pig No", "Sex", "Date of Birth", "Breed"]]
        for n in range(1, 5):
            grid.append([f"P{n:03d}", rng.choice(["M", "F"]), fmt_date(d0 + datetime.timedelta(days=rng.randint(0, 200)), "dd/MM/yyyy"), rng.choice(["Landrace", "Duroc"])])
        return _simple(case_id, "lookalike", "pig_records", "per-pig file with only 4 rows", grid, seed, ["tiny"], style_over={"delimiter": ","})
    if i == 2:   # per-pig with notes that mention counts of animals
        grid = [["Tag", "Sex", "Birth Date", "Breed", "Notes"]]
        notes = ["sold 3 piglets", "has 12 piglets", "", "moved with 8 others", "2nd litter of 11", ""]
        for n in range(1, 13):
            grid.append([_rand_tag(rng, n), rng.choice(["Male", "Female"]), fmt_date(d0 + datetime.timedelta(days=rng.randint(0, 400)), "dd/MM/yyyy"), rng.choice(["Landrace", "Duroc", "Large White"]), rng.choice(notes)])
        return _simple(case_id, "lookalike", "pig_records", "per-pig file whose Notes column mentions animal counts", grid, seed, ["numbers_in_notes"])
    # herd_counts look-alikes: built with the same table code so the answer key is exact
    rng2 = random.Random(f"{seed}:{case_id}")
    style = file_style(rng2)
    end = datetime.date(2026, 5, 31)
    if i == 3:   # breeding stock only, a single date, three classes
        classes = ["boar", "sow", "gilt"]
        herd = make_herd(rng2, classes, flows=False)
        items = [(STANDARD[c], c, herd[c]) for c in classes]
        date_text = "As at 31 May 2026"
        grid, totals = rows_table(title_rows=[["Breeding herd summary"], [date_text]], header_rows=[["Class", "Number"]], label_col=0, cols={"closing": 1},
                                  items=items, total_label=None, zero="0", total_zero="0", width=2)
        labels = {STANDARD[c]: c for c in classes}
        layout = {"orientation": "rows", "label_col": 0, "closing_col": 1, "labels": labels, "date_text": date_text, "farm_name": None}
        return _herd_lookalike(case_id, seed, style, grid, items, {"closing": 1}, labels, layout, None, date_info(date_text, "d MMM yyyy", None), {}, ["breeding_stock_only", "no_farm_name"], rng2)
    if i == 4:   # table starts at B3: two blank lines on top and one blank column on the left
        classes = ["sow", "piglet", "weaner", "grower", "finisher"]
        herd = make_herd(rng2, classes, flows=False)
        items = [(STANDARD[c], c, herd[c]) for c in classes]
        date_text = "Date: " + fmt_date(end, "dd/MM/yyyy")
        farm = "Dodowa Pig Farm"
        inner, totals = rows_table(title_rows=[[farm], [date_text]], header_rows=[["Class", "Count"]], label_col=0, cols={"closing": 1},
                                   items=items, total_label="Total", zero="0", total_zero="0", width=2)
        grid = [[], []] + [[""] + r for r in inner]
        labels = {**{STANDARD[c]: c for c in classes}, "Total": TOTAL}
        layout = {"orientation": "rows", "label_col": 1, "closing_col": 2, "labels": labels, "date_text": date_text, "farm_name": farm}
        return _herd_lookalike(case_id, seed, style, grid, items, {"closing": 2}, labels, layout, farm, date_info(date_text, "dd/MM/yyyy", "day"), totals, ["offset_table"], rng2)
    # i == 5: a big commercial herd: thousands separators and dashes for zero
    classes = ["boar", "sow", "gilt", "piglet", "weaner", "grower", "finisher"]
    big = {"boar": 14, "sow": 620, "gilt": 85, "piglet": 1480, "weaner": 1260, "grower": 1190, "finisher": 1730}
    items = [(STANDARD[c], c, {"closing": big[c]}) for c in classes]
    farm = "Techiman Valley Farm"
    date_text = "Date: " + fmt_date(end, "iso")
    grid = [[farm], [date_text], ["Class", "Count", "Notes"]]
    for lab, _, v in items:
        n = v["closing"]
        grid.append([lab, f"{n:,}" if n >= 1000 else str(n), "includes 40 on trial" if lab == "Weaners" else ""])
    grid.append(["Barrows", "-", ""])
    labels = {**{STANDARD[c]: c for c in classes}, "Barrows": "barrow"}
    items.append(("Barrows", "barrow", {"closing": 0}))
    layout = {"orientation": "rows", "label_col": 0, "closing_col": 1, "labels": labels, "date_text": date_text, "farm_name": farm}
    return _herd_lookalike(case_id, seed, style, grid, items, {"closing": 1}, labels, layout, farm, date_info(date_text, "iso", None), {}, ["thousands_separator", "dash_zero", "notes_with_numbers"], rng2)


def _herd_lookalike(case_id, seed, style, grid, items, cols, labels, layout, farm, dinfo, totals, tags, rng) -> CountsCase:
    truth = _truth_common(case_id, "lookalike", "lookalike", style, farm, dinfo, items, cols, labels, layout, [], False, ["tier:lookalike"] + tags, totals)
    truth["note"] = "herd counts in an unusual setting: " + ", ".join(tags)
    return CountsCase(case_id, "lookalike", "herd_counts", split_of(case_id), truth["tags"], style["encoding"], style["delimiter"],
                      render_csv(rng, grid, **style), truth)


HARD_NEGATIVES = [
    ("feed purchases (Date, Supplier, Item, Bags, Cost)", "has numbers but no pigs at all"),
    ("sales ledger by class (Date, Buyer, Class, Qty, Price): class words and numbers, but pigs SOLD, repeated classes", "the look-alike a rule that only counts class words falls for"),
    ("unrecognisable headers (codes and numbers)", "no way to tell what it is"),
    ("weekly FEED stock return: the exact weekly-report layout with Maize/Soya/Premix rows", "same shape as the real report, not pigs"),
    ("mortality log (Date, Pen, Cause, Number died)", "events, not a stock count; no pig ID, no class"),
    ("vaccination schedule (Date, Vaccine, Dose, Pen)", "unrelated to pig numbers"),
    ("expense ledger (Date, Item, Amount GHS)", "money, not pigs"),
    ("weekly stock return for OTHER livestock (Cattle, Goats, Sheep, Poultry)", "report layout, no pig classes"),
    ("an empty shell: a title and headers, no rows", "nothing to read"),
    ("pen inventory: one row per pen with Sows/Piglets/Weaners columns", "a per-pen count: totals by pen need a person to decide how to use it"),
]


def build_negative(i: int, seed: int = SEED) -> CountsCase:
    case_id = f"neg-{i + 1:02d}"
    rng = random.Random(f"{seed}:{case_id}:content")
    dates = [datetime.date(2026, 5, 4) + datetime.timedelta(days=7 * n) for n in range(8)]
    if i == 0:
        items = [("Maize", "Mensah Feeds"), ("Soya meal", "Tema Agro"), ("Premix", "Tema Agro"), ("Fish meal", "Mensah Feeds")]
        grid = [["Date", "Supplier", "Item", "Bags", "Cost (GHS)"]] + [[fmt_date(d, "dd/MM/yyyy"), s, it, str(rng.randint(5, 60)), str(rng.randint(500, 9000))] for d, (it, s) in zip(dates, items * 2)]
    elif i == 1:
        grid = [["Date", "Buyer", "Class", "Qty", "Price per pig"]]
        for d in dates:
            grid.append([fmt_date(d, "dd/MM/yyyy"), rng.choice(["Mr Mensah", "Akua Foods", "Kofi Butcher", "Hotel Pelican"]),
                         rng.choice(["Finishers", "Weaners", "Sows (culled)", "Finishers", "Piglets"]), str(rng.randint(1, 20)), str(rng.randint(150, 900))])
    elif i == 2:
        grid = [["Ref", "QX", "ZT", "Lvl"]] + [[f"R{n}", str(rng.randint(100, 999)), "".join(rng.choice("ABXZ") for _ in range(3)), str(rng.randint(1, 9))] for n in range(12)]
    elif i == 3:
        feed = ["Maize", "Soya meal", "Premix", "Fish meal", "Salt"]
        o = {f: rng.randint(5, 80) for f in feed}
        grid = [["NINGO - PRAMPRAM FARMS LTD"], ["WEEKLY FEED STOCK RETURNS"], ["PERIOD: 01/06/26 - 07/06/26"],
                ["OPENING STOCK", "No", "Received", "", "WASTAGE", "USED", "CLOSING STOCK"], ["", "", "+", "-", "", "", ""]]
        for f in feed:
            u, rcv = rng.randint(1, 10), rng.randint(0, 20)
            grid.append([f, str(o[f]), str(rcv) if rcv else "", "", "", str(u), str(o[f] + rcv - u)])
        grid.append(["Totals", str(sum(o.values()))])
    elif i == 4:
        grid = [["Date", "Pen", "Cause", "Number died"]] + [[fmt_date(d, "dd/MM/yyyy"), f"Pen {rng.randint(1, 9)}", rng.choice(["scours", "crushed", "unknown", "pneumonia"]), str(rng.randint(1, 4))] for d in dates[:6]]
    elif i == 5:
        grid = [["Date", "Vaccine", "Dose", "Pen"]] + [[fmt_date(d, "dd/MM/yyyy"), rng.choice(["Swine fever", "Parvo", "Erysipelas", "Iron injection"]), f"{rng.choice([1, 2, 5])} ml", f"Pen {rng.randint(1, 9)}"] for d in dates]
    elif i == 6:
        grid = [["Date", "Item", "Amount (GHS)"]] + [[fmt_date(d, "dd/MM/yyyy"), rng.choice(["Diesel", "Labour", "Drugs", "Water", "Repairs"]), str(rng.randint(80, 4000))] for d in dates]
    elif i == 7:
        o = {f: rng.randint(3, 60) for f in ["Cattle", "Goats", "Sheep", "Poultry"]}
        grid = [["Akosombo Ridge Farms"], ["WEEKLY LIVESTOCK STOCK RETURNS"], ["PERIOD: 08/06/26 - 14/06/26"],
                ["OPENING STOCK", "No", "Transfer", "", "MORTALITY", "SALES", "CLOSING STOCK"], ["", "", "+", "-", "", "", ""]]
        for f, n in o.items():
            grid.append([f, str(n), "", "", "", "", str(n)])
        grid.append(["Totals", str(sum(o.values())), "", "", "", "", str(sum(o.values()))])
    elif i == 8:
        grid = [["Kwahu Hills Piggery"], ["Date: 07/06/2026"], ["Class", "Count"]]
    else:
        grid = [["Pen", "Sows", "Piglets", "Weaners"]] + [[f"Pen {n}", str(rng.randint(0, 9)), str(rng.randint(0, 40)), str(rng.randint(0, 30))] for n in range(1, 7)]
    title, why = HARD_NEGATIVES[i]
    return _simple(case_id, "negative", "unsure", f"{title}. Why unsure: {why}.", grid, seed, ["hard_negative"])


# -------------------------------------------------------------------------------------------------
# build / save / load
# -------------------------------------------------------------------------------------------------
N_A, N_B, N_C, N_LOOK, N_NEG = 16, 12, 12, 6, 10


def build_counts_corpus(seed: int = SEED) -> list[CountsCase]:
    return ([build_a(i, seed) for i in range(N_A)] + [build_b(i, seed) for i in range(N_B)] + [build_c(i, seed) for i in range(N_C)]
            + [build_lookalike(i, seed) for i in range(N_LOOK)] + [build_negative(i, seed) for i in range(N_NEG)])


def write_counts_corpus(cases: list[CountsCase], directory: Path = DEFAULT_DIR, seed: int = SEED) -> None:
    cdir = directory / "cases"
    cdir.mkdir(parents=True, exist_ok=True)
    manifest = []
    for c in cases:
        (cdir / f"{c.id}.csv").write_bytes(c.csv_bytes)
        (cdir / f"{c.id}.truth.json").write_text(json.dumps({**c.truth, "split": c.split}, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
        manifest.append({"id": c.id, "tier": c.tier, "route": c.route, "split": c.split, "csv_sha256": hashlib.sha256(c.csv_bytes).hexdigest()})
    (directory / "manifest.json").write_text(json.dumps({"seed": seed, "cases": manifest}, indent=1) + "\n", encoding="utf-8")


def load_counts_corpus(directory: Path = DEFAULT_DIR) -> list[CountsCase]:
    manifest = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
    out = []
    for e in manifest["cases"]:
        truth = json.loads((directory / "cases" / f"{e['id']}.truth.json").read_text(encoding="utf-8"))
        split = truth.pop("split")
        out.append(CountsCase(e["id"], e["tier"], e["route"], split, truth.get("tags", []), truth["encoding"], truth["delimiter"],
                              (directory / "cases" / f"{e['id']}.csv").read_bytes(), truth))
    return out


@dataclass
class RoutingItem:
    id: str
    source: str                  # "pig_corpus" | "counts" | "lookalike" | "negative"
    route: str                   # the TRUE route
    split: str
    data: bytes
    truth: dict = field(default_factory=dict)       # the count answer key when route == herd_counts


def routing_items(counts_dir: Path = DEFAULT_DIR, pig_dir: Path = PIG_CORPUS_DIR) -> list[RoutingItem]:
    """The routing test set. The 106 per-pig files are read as they are (never modified)."""
    items = []
    pig_manifest = json.loads((pig_dir / "manifest.json").read_text(encoding="utf-8"))
    for e in pig_manifest["cases"]:
        items.append(RoutingItem(e["id"], "pig_corpus", "pig_records", e["split"], (pig_dir / "cases" / f"{e['id']}.csv").read_bytes()))
    for c in load_counts_corpus(counts_dir):
        src = {"A": "counts", "B": "counts", "C": "counts", "lookalike": "lookalike", "negative": "negative"}[c.tier]
        items.append(RoutingItem(c.id, src, c.route, c.split, c.csv_bytes, c.truth if c.route == "herd_counts" else {}))
    return items
