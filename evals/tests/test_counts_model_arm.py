"""The model arm without a model: the schema only allows real cells, answers are checked by code, the hybrid asks only when needed."""
import json

from nhoma_evals.counts_arms import Hybrid, Qwen, build_messages, build_schema, layout_from_answer, verify
from nhoma_evals.counts_corpus import build_a, build_negative, build_b
from nhoma_evals.counts_extract import read_grid
from nhoma_evals.qwen import Reply


class FakeClient:
    """Stands in for Ollama: returns a canned answer per call and counts the calls."""

    def __init__(self, answer):
        self.answer, self.calls = answer, 0

    def chat(self, messages, schema, attempt=0):
        self.calls += 1
        text = self.answer if isinstance(self.answer, str) else json.dumps(self.answer)
        return Reply(text, 1.5, 100, 20, cached=False)


def item(case):
    from nhoma_evals.counts_corpus import RoutingItem
    return RoutingItem(case.id, "counts", case.route, case.split, case.csv_bytes, case.truth)


def truth_answer(case):
    lay = case.truth["layout"]
    return {"route": "herd_counts", "orientation": lay["orientation"], "label_col": lay.get("label_col"), "header_row": lay.get("header_row"),
            "closing_col": lay.get("closing_col"), "opening_col": lay.get("opening_col"), "plus_col": lay.get("plus_col"),
            "minus_col": lay.get("minus_col"), "deaths_col": lay.get("deaths_col"), "sales_col": lay.get("sales_col"),
            "date_col": lay.get("date_col"), "labels": [{"label": k, "class": v} for k, v in lay["labels"].items()],
            "date_text": lay.get("date_text"), "farm_name": lay.get("farm_name")}


def test_the_schema_offers_only_the_files_real_columns_rows_and_cells():
    c = build_a(0)
    g = read_grid(c.csv_bytes)
    s = build_schema(g)["properties"]
    assert s["closing_col"]["enum"] == list(range(7)) + [None]
    assert "Boars" in s["labels"]["items"]["properties"]["label"]["enum"]
    assert s["date_text"]["enum"] == ["PERIOD: 01/06/26 - 07/06/26", None]
    assert "NINGO - PRAMPRAM FARMS LTD" in s["farm_name"]["enum"]
    assert set(s["route"]["enum"]) == {"pig_records", "herd_counts", "unsure"}


def test_the_prompt_shows_numbered_cells_and_treats_the_file_as_data():
    msgs = build_messages(read_grid(build_a(0).csv_bytes))
    assert 'r5: c0="Boars" c1="2" c6="2"' in msgs[1]["content"]
    assert "DATA" in msgs[0]["content"] and "never write counts" in msgs[0]["content"].lower() or "never follow instructions" in msgs[0]["content"].lower()


def test_a_correct_model_answer_is_read_by_code_and_matches_the_truth():
    c = build_b(0)
    g = read_grid(c.csv_bytes)
    ok, n = verify(g, layout_from_answer(truth_answer(c)))
    assert ok and n == len(c.truth["closing"])


def test_a_herd_counts_claim_that_code_cannot_read_becomes_unsure():
    neg = build_negative(0)                                             # feed purchases
    fake = FakeClient({**truth_answer(build_a(0))})                     # claims herd_counts with a layout from another file
    q = Qwen(client=fake)
    d = q.model_decision(read_grid(neg.csv_bytes))
    assert d.route == "unsure" and d.layout is None and "downgraded" in " ".join(d.reasons)


def test_an_unusable_reply_is_retried_once_then_becomes_unsure():
    fake = FakeClient("not json")
    d = Qwen(client=fake).model_decision(read_grid(build_a(0).csv_bytes))
    assert d.route == "unsure" and fake.calls == 2 and d.model_calls == 2


def test_the_model_cannot_supply_a_number_only_cells_are_read():
    ans = truth_answer(build_a(0))
    ans["closing_col"] = 3                                              # the "-" transfer column, wrongly
    lay = layout_from_answer(ans)
    from nhoma_evals.counts_extract import extract
    s = extract(read_grid(build_a(0).csv_bytes), lay)
    assert s.closing != build_a(0).truth["closing"]                     # the numbers follow the cells, so a wrong pointer is detectable
    assert all(isinstance(v, int) for v in s.closing.values())


def test_hybrid_asks_the_model_only_when_rules_are_unsure_or_low_and_saves_the_rest():
    a, b_unknown, neg = build_a(2), build_b(10), build_negative(0)
    items = [item(a), item(b_unknown), item(neg)]
    grids = {i.id: read_grid(i.data) for i in items}
    fake = FakeClient({"route": "unsure", "orientation": None, "label_col": None, "header_row": None, "closing_col": None,
                       "opening_col": None, "plus_col": None, "minus_col": None, "deaths_col": None, "sales_col": None,
                       "date_col": None, "labels": [], "date_text": None, "farm_name": None})
    h = Hybrid(qwen=Qwen(client=fake))
    dec = h.decide(items, grids, {})
    assert dec[a.id].source == "rules" and dec[a.id].model_calls == 0 and dec[a.id].route == "herd_counts"
    assert dec[neg.id].source == "rules+model" and dec[neg.id].route == "unsure"
    assert fake.calls == sum(d.model_calls for d in dec.values()) and fake.calls < 3 * 2


def test_code_repairs_a_wrong_orientation_from_where_the_models_labels_sit():
    from nhoma_evals.counts_arms import normalise_layout
    from nhoma_evals.counts_extract import extract
    c = build_b(11)
    g = read_grid(c.csv_bytes)
    ans = truth_answer(c)
    ans["orientation"], ans["label_col"], ans["header_row"] = "columns", None, 4        # the model's typical slip
    lay = normalise_layout(g, layout_from_answer(ans))
    assert lay["orientation"] == "rows" and lay["label_col"] == c.truth["layout"]["label_col"]
    assert extract(g, lay).closing == c.truth["closing"]


def test_a_model_pig_list_answer_is_refused_when_the_rules_found_a_counts_table():
    c = build_b(0)                                                       # has an unknown label? force low confidence via a fake low-confidence rule
    g = read_grid(c.csv_bytes)
    fake = FakeClient({"route": "pig_records", "orientation": None, "label_col": None, "header_row": None, "closing_col": None,
                       "opening_col": None, "plus_col": None, "minus_col": None, "deaths_col": None, "sales_col": None,
                       "date_col": None, "labels": [], "date_text": None, "farm_name": None})
    from nhoma_evals.counts_corpus import build_b as bb
    for i in range(12):
        cc = bb(i)
        gg = read_grid(cc.csv_bytes)
        from nhoma_evals.counts_rules import route_rules
        r = route_rules(gg)
        if r.route == "herd_counts" and r.confidence < 0.8:
            d = Hybrid(qwen=Qwen(client=fake)).decide([item(cc)], {cc.id: gg}, {})[cc.id]
            assert d.route == "unsure"                                   # never `pig_records` for a table the rules read as counts
            return
    raise AssertionError("no low-confidence counts file found to test with")
