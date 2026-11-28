import json
import pathlib
import sys

import pytest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "src"))

from leadproc.csvimport import ImportRejected, parse_csv, suggest_mapping  # noqa: E402
from leadproc.dedupe import find_candidates  # noqa: E402
from leadproc.normalize import company_key, normalize_domain, normalize_email, normalize_name, normalize_phone  # noqa: E402
from leadproc.scoring import ScoringConfig, score_lead  # noqa: E402

SAMPLE = pathlib.Path(__file__).resolve().parents[1] / "samples" / "leads_sample.csv"


def test_normalizers():
    assert normalize_email("  Bob@Hooli.TEST ") == "bob@hooli.test"
    assert normalize_phone("+1 (555) 123-0001") == "+15551230001"
    assert normalize_phone("555-123-0002 ext 4") == "5551230002"
    assert normalize_name("  mary   ANN ") == "Mary Ann" and normalize_name("McDonald") == "McDonald"
    assert normalize_domain("https://www.Initech.test/about") == "initech.test"
    assert company_key("Initech, Inc.") == company_key("INITECH") == "initech"
    assert normalize_email("") is None


@pytest.mark.parametrize("bad", ["abc", "a@b", "a b@c.com", "x" * 260 + "@a.com"])
def test_bad_email(bad):
    with pytest.raises(ValueError):
        normalize_email(bad)


@pytest.mark.parametrize("bad", ["12", "call me", "1" * 20])
def test_bad_phone(bad):
    with pytest.raises(ValueError):
        normalize_phone(bad)


def test_sample_report_with_line_numbers():
    rep = parse_csv(SAMPLE.read_bytes())
    assert rep.summary == {"total_rows": 7, "valid_rows": 3, "invalid_rows": 3, "in_file_duplicates": 1, "error_count": 3}
    assert {(e.line, e.field) for e in rep.errors} == {(5, "last_name"), (6, "email"), (7, "phone")}
    lines = sorted({e.line for e in rep.errors})
    assert lines == [5, 6, 7]
    assert rep.duplicates_in_file[0]["line"] == 3 and rep.duplicates_in_file[0]["duplicate_of_line"] == 2
    assert rep.valid[0]["email"] == "alice@initech.test" and rep.valid[0]["first_name"] == "Alice"


def test_deterministic():
    a = json.dumps(parse_csv(SAMPLE.read_bytes()).valid, sort_keys=True)
    assert a == json.dumps(parse_csv(SAMPLE.read_bytes()).valid, sort_keys=True)


def test_file_level_rejections():
    with pytest.raises(ImportRejected, match="empty"):
        parse_csv(b"")
    with pytest.raises(ImportRejected, match="UTF-8"):
        parse_csv(b"\xff\xfe\x00bad")
    with pytest.raises(ImportRejected, match="Required columns"):
        parse_csv("email\na@b.co\n")
    with pytest.raises(ImportRejected, match="larger"):
        parse_csv("first_name,last_name,email\n" + "a,b,c@d.co\n" * 100, max_bytes=50)
    with pytest.raises(ImportRejected, match="more than 2 rows"):
        parse_csv("first_name,last_name,email\na,b,c1@d.co\na,b,c2@d.co\na,b,c3@d.co\n", max_rows=2)


def test_formula_like_cells_are_kept_as_text_not_executed():
    rep = parse_csv("first_name,last_name,email\n=cmd|' /C calc'!A0,Smith,s@x.co\n")
    assert rep.valid[0]["first_name"].startswith("=")  # stored as plain text; API must escape on CSV export


def test_mapping_suggestion():
    m = suggest_mapping(["First Name", "Surname", "E-mail", "Weird"])
    assert m == {"First Name": "first_name", "Surname": "last_name", "E-mail": "email", "Weird": None}


def test_duplicate_candidates_exact_and_fuzzy():
    incoming = [
        {"line": 2, "first_name": "Alice", "last_name": "Nguyen", "email": "alice@initech.test", "phone": None, "company_key": "initech"},
        {"line": 3, "first_name": "Alicia", "last_name": "Nguyen", "email": None, "phone": None, "company_key": "initech"},
    ]
    existing = [{"id": "c1", "first_name": "Alice", "last_name": "Nguyen", "email": "alice@initech.test", "phone": None, "company_key": "initech"}]
    c = find_candidates(incoming, existing)
    assert c[0] == {"left": "ex:c1", "right": "in:2", "reason": "exact_email", "confidence": 100}
    assert any(x["reason"] == "similar_name_same_company" for x in c)
    assert find_candidates(incoming, existing) == c  # deterministic
    assert find_candidates([], existing) == []  # existing-vs-existing never reported


def test_scoring_is_explainable_and_configurable():
    lead = {"email": "ceo@bigco.test", "phone": "+15551230001", "company": "BigCo", "title": "CEO", "source": "referral"}
    r = score_lead(lead)
    assert r["score"] == 100 and sum(f["points"] for f in r["factors"]) >= 100  # clamped
    assert {f["name"] for f in r["factors"]} == {"work_email", "has_phone", "has_company", "senior_title", "source"}
    low = score_lead({"email": "a@gmail.com", "source": "import"})
    assert low["score"] == 10 and [f["name"] for f in low["factors"]] == ["free_email", "source"]
    cfg = ScoringConfig(has_phone=0)
    assert "has_phone" not in {f["name"] for f in score_lead(lead, cfg)["factors"]}
    with pytest.raises(ValueError):
        ScoringConfig(work_email=999)
    assert score_lead({})["score"] == 0
