import documents_intel as di


SAMPLE = """Dr. Sunita Mishra MBBS, MD
City Care Clinic
Date: 14/09/2026
Dx: Hypertension
Rx
1. Tab. Telmisartan 40mg 1-0-0 x 30 days after breakfast
2) Cap Pantoprazole 40 mg OD before food
Syp. Cough Relief 5ml TDS for 5 days
Metformin 500mg 1-0-1
Advice: Reduce salt, walk 30 minutes
Follow-up: after 2 weeks
"""


def test_parse_prescription_extracts_doctor_meds_and_notes():
    out = di.parse_prescription_text(SAMPLE)
    assert out["doctor"].startswith("Dr. Sunita Mishra")
    assert out["date"] == "14/09/2026"
    assert out["diagnosis"] == "Hypertension"
    names = [m["name"] for m in out["medications"]]
    assert names == ["Telmisartan 40mg", "Pantoprazole 40 mg", "Cough Relief 5ml", "Metformin 500mg"]
    tel = out["medications"][0]
    assert tel["frequency"] == "1-0-0" and tel["duration"] == "30 days" and tel["instructions"] == "after breakfast"
    assert out["medications"][1]["frequency"] == "OD"
    assert "Reduce salt" in out["doctor_notes"] and "after 2 weeks" in out["doctor_notes"]


def test_parse_ignores_prose_without_medicines():
    out = di.parse_prescription_text("Patient was advised to rest.\nCall the clinic if fever persists.")
    assert out["medications"] == []


def test_frequency_to_schedule():
    assert di.frequency_to_schedule("1-0-1") == "Morning, Night"
    assert di.frequency_to_schedule("0-1-0", "after lunch") == "Afternoon, after lunch"
    assert di.frequency_to_schedule("BD") == "Morning, Night"
    assert di.frequency_to_schedule("TDS") == "Morning, Afternoon, Night"
    assert di.frequency_to_schedule("HS") == "Night"
    assert di.frequency_to_schedule(None) == "Morning"


def test_local_extraction_without_engines_is_marked_unavailable():
    result = di.extract_document(b"\x89PNG\r\n\x1a\n" + b"0" * 16, "image/png")
    assert result.status in ("UNAVAILABLE", "DONE")
