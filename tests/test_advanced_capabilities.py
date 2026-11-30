"""Tests for advanced capabilities: GPS location tracking, Care Directories (Hospitals & Doctors),
and Semantic Document RAG search.
"""
from fastapi.testclient import TestClient

import documents_intel
import geo


def test_geo_haversine_and_geofencing():
    # Distance between two known points in Bhubaneswar:
    # Point A: 20.2961, 85.8245
    # Point B: 20.2970, 85.8250 (~112 meters)
    dist = geo.haversine_m(20.2961, 85.8245, 20.2970, 85.8250)
    assert 100 < dist < 130

    # Within 200m radius -> HOME
    status, d = geo.geofence_state(20.2970, 85.8250, 20.2961, 85.8245, radius_meters=200)
    assert status == "HOME"
    assert d is not None and d < 200

    # Beyond 200m radius (~1.5 km away) -> AWAY
    status, d = geo.geofence_state(20.3100, 85.8300, 20.2961, 85.8245, radius_meters=200)
    assert status == "AWAY"
    assert d is not None and d > 1000

    # Missing coordinates -> UNKNOWN
    status, d = geo.geofence_state(None, 85.8245, 20.2961, 85.8245)
    assert status == "UNKNOWN"
    assert d is None


def test_location_workflow(client: TestClient, parent: dict, child: dict, family_id: str):
    # Child queries location
    res = client.get(f"/family/{family_id}/location", headers={"Authorization": child["Authorization"]})
    assert res.status_code == 200, res.text
    data = res.json()
    assert "parent_name" in data
    assert "status" in data
    assert "geofence" in data

    # Parent updates location (within home geofence)
    home_lat = data["geofence"].get("home_lat") or 20.2961
    home_lng = data["geofence"].get("home_lng") or 85.8245

    res = client.post(
        f"/family/{family_id}/location",
        headers={"Authorization": parent["Authorization"]},
        json={"latitude": home_lat, "longitude": home_lng, "accuracy_m": 5.0},
    )
    assert res.status_code == 200, res.text
    update_data = res.json()
    assert update_data["status"] == "HOME"
    assert update_data["distance_from_home_m"] is not None and update_data["distance_from_home_m"] < 10

    # Parent updates location outside geofence
    res = client.post(
        f"/family/{family_id}/location",
        headers={"Authorization": parent["Authorization"]},
        json={"latitude": home_lat + 0.05, "longitude": home_lng + 0.05, "accuracy_m": 10.0},
    )
    assert res.status_code == 200
    away_data = res.json()
    assert away_data["status"] == "AWAY"
    assert away_data["distance_from_home_m"] > 5000

    # Non-parent cannot update location
    res = client.post(
        f"/family/{family_id}/location",
        headers={"Authorization": child["Authorization"]},
        json={"latitude": home_lat, "longitude": home_lng},
    )
    assert res.status_code == 403


def test_care_directory_hospitals_and_doctors(client: TestClient, child: dict, family_id: str):
    headers = {"Authorization": child["Authorization"]}

    # Create Hospital
    hosp_payload = {
        "name": "Apollo Hospitals Bhubaneswar",
        "address": "Plot No. 251, Old Sainik School Road",
        "phone": "+916746661016",
        "emergency_phone": "+916746661066",
        "specialties": ["Cardiology", "Neurology", "Orthopedics"],
        "has_emergency": True,
        "latitude": 20.3080,
        "longitude": 85.8340,
    }
    res = client.post(f"/family/{family_id}/directory/hospitals", headers=headers, json=hosp_payload)
    assert res.status_code == 201, res.text
    hosp_data = res.json()
    hosp_id = hosp_data["id"]
    assert hosp_data["name"] == hosp_payload["name"]
    assert hosp_data["has_emergency"] is True

    # List Hospitals and test distance sorting
    res = client.get(
        f"/family/{family_id}/directory/hospitals",
        headers=headers,
        params={"lat": 20.2961, "lng": 85.8245, "emergency_only": True},
    )
    assert res.status_code == 200
    hospitals = res.json()
    assert any(h["id"] == hosp_id for h in hospitals)
    match = next(h for h in hospitals if h["id"] == hosp_id)
    assert match["distance_km"] is not None and match["distance_km"] > 0

    # Create Doctor associated with Hospital
    doc_payload = {
        "name": "Dr. Subhashish Mohanty",
        "specialty": "Cardiology",
        "phone": "+919876543210",
        "hospital_id": hosp_id,
        "available_days": "Mon-Fri",
        "consultation_fee": 800,
        "notes": "Chief Cardiologist",
    }
    res = client.post(f"/family/{family_id}/directory/doctors", headers=headers, json=doc_payload)
    assert res.status_code == 201, res.text
    doc_data = res.json()
    assert doc_data["name"] == doc_payload["name"]
    assert doc_data["hospital_name"] == hosp_payload["name"]

    # List Doctors with specialty filter
    res = client.get(
        f"/family/{family_id}/directory/doctors",
        headers=headers,
        params={"specialty": "Cardio"},
    )
    assert res.status_code == 200
    docs = res.json()
    assert any(d["name"] == doc_payload["name"] for d in docs)


def test_semantic_document_chunking_and_rag(client: TestClient, child: dict, family_id: str):
    # Test Chunking
    sample_text = (
        "Patient: Ramesh Sharma. Age: 68. Date: 12-Jan-2026.\n"
        "Diagnosis: Essential Hypertension and Type 2 Diabetes.\n"
        "Prescription:\n"
        "1. Tab Telmisartan 40mg - 1 tablet OD morning after food.\n"
        "2. Tab Metformin 500mg - 1 tablet BD morning and night after food.\n"
        "Advice: Regular BP check and fasting blood glucose test after 4 weeks."
    )
    chunks = documents_intel.chunk_text(sample_text, size=100, overlap=20)
    assert len(chunks) >= 2
    assert all(len(c) <= 120 for c in chunks)

    # Test Embeddings (Local deterministic model)
    vectors, model_tag = documents_intel.embed_texts(["Telmisartan 40mg hypertension", "Blood sugar test"])
    assert len(vectors) == 2
    assert len(vectors[0]) > 0
    assert "local" in model_tag

    # Test Document Upload and Search Endpoint
    import seed
    headers = {"Authorization": child["Authorization"]}
    pdf_bytes = seed._sample_prescription_pdf([
        "Dr. Subhashish Mohanty",
        "Department of Cardiology",
        "Tab Telmisartan 40mg",
        "Advice: ECG follow up"
    ])
    files = {"file": ("prescription.pdf", pdf_bytes, "application/pdf")}
    res = client.post(
        f"/family/{family_id}/documents",
        headers=headers,
        data={"title": "Dr Mohanty Cardiology Prescription", "doc_type": "PRESCRIPTION"},
        files=files,
    )
    assert res.status_code in (200, 201), res.text
    doc = res.json()

    # Search documents via query endpoint
    res = client.get(
        f"/family/{family_id}/documents/search",
        headers=headers,
        params={"query": "Cardiology"},
    )
    assert res.status_code == 200
    hits = res.json()
    assert isinstance(hits, list)
    # The uploaded document with title "Dr Mohanty Cardiology Prescription" matches
    assert any(hit["document"]["id"] == doc["id"] for hit in hits)


def test_tenant_isolation_and_cross_family_boundaries(client: TestClient, child: dict, family_id: str):
    """Zero-tolerance multi-tenant security verification:
    Family B users cannot access Family A resources, and Family A documents never leak into Family B searches.
    """
    # 1. Register and login User B
    phone_b = "+916666666666"
    client.post("/auth/login", json={"phone": phone_b})
    res_b = client.post("/auth/verify", json={"phone": phone_b, "otp": "123456", "name": "Kavita Verma", "role": "CHILD"})
    assert res_b.status_code == 200, res_b.text
    user_b_data = res_b.json()
    auth_b = {"Authorization": f"Bearer {user_b_data['access_token']}"}

    # 2. User B creates their own Family B
    create_res = client.post("/family/create", headers=auth_b, json={"user_id": user_b_data["user_id"], "name": "Verma Family"})
    assert create_res.status_code == 200, create_res.text
    family_b_id = create_res.json()["family_id"]
    assert family_b_id != family_id

    # 3. User B attempts unauthorized access to Family A's resources
    family_a_endpoints = [
        f"/family/{family_id}/pulse",
        f"/family/{family_id}/medications",
        f"/family/{family_id}/appointments",
        f"/family/{family_id}/documents",
        f"/family/{family_id}/location",
        f"/family/{family_id}/sos/active",
        f"/family/{family_id}/timeline",
    ]
    for endpoint in family_a_endpoints:
        res = client.get(endpoint, headers=auth_b)
        assert res.status_code == 403, f"Expected 403 on {endpoint} for unauthorized User B, got {res.status_code}"

    # 4. Cross-tenant RAG isolation: Family B search must NEVER return Family A's document
    res_search_b = client.get(
        f"/family/{family_b_id}/documents/search",
        headers=auth_b,
        params={"query": "Cardiology"},
    )
    assert res_search_b.status_code == 200
    hits_b = res_search_b.json()
    assert len(hits_b) == 0, "Family B search leaked Family A documents!"

    # 5. User A cannot access Family B's resources
    res_a_on_b = client.get(f"/family/{family_b_id}/pulse", headers={"Authorization": child["Authorization"]})
    assert res_a_on_b.status_code == 403

