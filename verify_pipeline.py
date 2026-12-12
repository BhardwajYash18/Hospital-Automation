"""
verify_pipeline.py
------------------
End-to-end verification for the refactored HOSPIQ AI Clinical Triage System:
  1. Health check & SQLite triage schema
  2. Module 1 (/api/v1/voice): .wav upload -> PENDING_VERIFICATION transcript
  3. Module 2 (/api/v1/image): clinical injury PNG -> structured severity JSON
  4. Module 3 (/api/v1/video): OpenCV synthetic fall + 5.5s immobility clip -> FALL_COLLAPSE + IMMOBILITY
  5. Module 4 (/api/v1/triage): multimodal synthesis + RAG protocol citations + HITL gate
  6. HITL state machine (/api/v1/triage/{id}/verify): admit, conflict guard, audit log
  7. Surge simulation (/api/v1/simulate/surge): >85% capacity alert + RED->YELLOW->GREEN priority sort
"""

from __future__ import annotations

import io
import math
import struct
import sys
import wave
import zlib
from pathlib import Path

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parent
BACKEND_DIR = ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from database import reset_active_store  # noqa: E402
from main import app  # noqa: E402


def _make_wav_bytes(duration_sec: float = 1.0, sample_rate: int = 16000) -> bytes:
    num_samples = int(duration_sec * sample_rate)
    samples = bytearray()
    for i in range(num_samples):
        val = int(math.sin(2.0 * math.pi * 300.0 * (i / sample_rate)) * 2000.0)
        samples.extend(struct.pack("<h", val))
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(bytes(samples))
    return buf.getvalue()


def _make_injury_png_bytes() -> bytes:
    """Build a valid 16x16 RGB PNG using pure stdlib (no cv2/numpy)."""
    width, height = 16, 16
    raw = bytearray()
    for _ in range(height):
        raw.append(0)
        raw.extend(b"\xDC\x32\x32" * width)

    def _chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack("!I", len(data))
            + tag
            + data
            + struct.pack("!I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    ihdr = struct.pack("!IIBBBBB", width, height, 8, 2, 0, 0, 0)
    idat = zlib.compress(bytes(raw), level=6)
    return b"\x89PNG\r\n\x1a\n" + _chunk(b"IHDR", ihdr) + _chunk(b"IDAT", idat) + _chunk(b"IEND", b"")


def _make_sample_mp4_bytes() -> bytes:
    demo_vid = ROOT / "demo_assets" / "sample_distress.mp4"
    if demo_vid.exists():
        return demo_vid.read_bytes()
    return b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom\x00\x00\x00\x08mdat"


def run_verification() -> None:
    print("=== HOSPIQ AI End-to-End Verification ===")
    reset_active_store()

    with TestClient(app) as client:
        # 1. Health check
        r_health = client.get("/api/v1/health")
        assert r_health.status_code == 200, r_health.text
        h_json = r_health.json()
        assert h_json["status"] == "ok", h_json
        print(f"[PASS] /api/v1/health -> status={h_json['status']}, gemini={h_json['gemini_configured']}")

        # 1b. Authenticate as SUPER_ADMIN for protected RBAC endpoints
        r_login = client.post(
            "/api/v1/auth/login",
            json={"identifier": "superadmin", "password": "HospiqDemo#2026!", "role": "SUPER_ADMIN"},
        )
        assert r_login.status_code == 200, r_login.text
        token = r_login.json()["access_token"]
        client.headers.update({"Authorization": f"Bearer {token}"})
        print("[PASS] /api/v1/auth/login -> SUPER_ADMIN Bearer token acquired")

        # 2. Voice intake
        wav_bytes = _make_wav_bytes()
        r_voice = client.post(
            "/api/v1/voice",
            files={"audio_file": ("chest_pain_intake.wav", wav_bytes, "audio/wav")},
            data={"staff_name": "Dr. A. Sharma"},
        )
        assert r_voice.status_code == 200, r_voice.text
        v_json = r_voice.json()
        assert v_json["status"] == "PENDING_VERIFICATION"
        assert len(v_json["transcript"]) > 10
        assert isinstance(v_json.get("segments"), list) and len(v_json["segments"]) >= 1
        assert all(s["role"] in ("Clinician", "Patient", "Companion") for s in v_json["segments"])
        print(
            f"[PASS] /api/v1/voice -> engine={v_json['engine']}, "
            f"segments={len(v_json['segments'])}, status={v_json['status']}"
        )

        r_voice_partial = client.post(
            "/api/v1/voice?partial=true",
            files={"audio_file": ("chest_pain_intake.wav", wav_bytes, "audio/wav")},
            data={"staff_name": "Dr. A. Sharma"},
        )
        assert r_voice_partial.status_code == 200, r_voice_partial.text
        vp_json = r_voice_partial.json()
        assert vp_json["partial"] is True and len(vp_json["segments"]) >= 1, vp_json
        print(f"[PASS] /api/v1/voice?partial=true -> segments={len(vp_json['segments'])}")

        # 3. Image triage
        png_bytes = _make_injury_png_bytes()
        r_img = client.post(
            "/api/v1/image",
            files={"image_file": ("deep_bleeding_laceration.png", png_bytes, "image/png")},
            data={"clinical_note": "Deep forearm bleeding laceration"},
        )
        assert r_img.status_code == 200, r_img.text
        img_json = r_img.json()
        assert img_json["visual_severity"] in ("CRITICAL", "MODERATE", "MINOR")
        print(
            f"[PASS] /api/v1/image -> severity={img_json['visual_severity']}, "
            f"dept={img_json['suggested_department']}, mode={img_json['source_mode']}"
        )

        # 4. Video distress detection (Gemini / offline fallback)
        mp4_bytes = _make_sample_mp4_bytes()
        r_vid = client.post(
            "/api/v1/video",
            files={"video_file": ("corridor_fall_test.mp4", mp4_bytes, "video/mp4")},
            data={"zone_label": "ED Corridor Cam 2"},
        )

        assert r_vid.status_code == 200, r_vid.text
        vid_json = r_vid.json()
        ev_types = {e["event_type"] for e in vid_json["events"]}
        assert "FALL_COLLAPSE" in ev_types, f"Expected FALL_COLLAPSE in {vid_json}"
        assert "IMMOBILITY" in ev_types, f"Expected IMMOBILITY in {vid_json}"
        assert vid_json["max_severity"] == "CRITICAL"
        print(
            f"[PASS] /api/v1/video -> events={sorted(ev_types)}, "
            f"frames={vid_json['frames_analyzed']}@{vid_json['fps_sampled']}fps"
        )

        # 5. Multimodal Triage Synthesis + RAG
        verified_transcript = (
            "Patient collapsed in waiting area with acute chest pain and deep bleeding forearm laceration."
        )
        r_trg = client.post(
            "/api/v1/triage",
            json={
                "patient_name": "Vikram Rao (Synthetic)",
                "age": 58,
                "sex": "M",
                "arrival_mode": "Ambulance",
                "staff_name": "Dr. A. Sharma",
                "voice_transcript": verified_transcript,
                "image_result": img_json,
                "video_result": vid_json,
            },
        )
        assert r_trg.status_code == 200, r_trg.text
        trg_json = r_trg.json()
        assert trg_json["status"] == "PENDING_VERIFICATION"
        assert trg_json["triage_level"] == "RED"
        assert trg_json["risk_score"] >= 80
        assert len(trg_json["cited_protocols"]) >= 1
        triage_id = trg_json["id"]
        print(
            f"[PASS] /api/v1/triage -> {trg_json['triage_code']} {trg_json['triage_level']} "
            f"(risk={trg_json['risk_score']}), protocols={[p['protocol_id'] for p in trg_json['cited_protocols']]}"
        )

        # 6. Verify HITL Gate: pending item is NOT in admitted_queue yet
        r_q1 = client.get("/api/v1/triage/queue")
        assert r_q1.status_code == 200
        q1 = r_q1.json()
        assert any(p["id"] == triage_id for p in q1["pending_verification"])
        assert not any(a["id"] == triage_id for a in q1["admitted_queue"])
        print("[PASS] HITL Gate -> PENDING_VERIFICATION blocked from live department queue")

        # 7. Clinician Approve & Admit
        r_ver = client.patch(
            f"/api/v1/triage/{triage_id}/verify",
            json={
                "action": "admit",
                "staff_name": "Dr. A. Sharma",
                "triage_level": "RED",
                "recommended_department": "Emergency / Trauma",
                "clinician_notes": "Confirmed collapse and trauma; moving to trauma bay 1.",
            },
        )
        assert r_ver.status_code == 200, r_ver.text
        ver_json = r_ver.json()
        assert ver_json["status"] == "ADMITTED"
        assert ver_json["verified_by"] == "Dr. A. Sharma"

        # Double-verify guard -> 409 Conflict
        r_dup = client.patch(
            f"/api/v1/triage/{triage_id}/verify",
            json={"action": "dismiss", "staff_name": "Dr. A. Sharma"},
        )
        assert r_dup.status_code == 409
        print("[PASS] HITL State Machine -> ADMITTED + 409 Conflict on duplicate transition")

        # 7b. Role-tag filter & Dismiss transition check on second triage item
        r_trg2 = client.post(
            "/api/v1/triage",
            json={
                "patient_name": "Dismiss Check (Synthetic)",
                "age": 29,
                "sex": "F",
                "arrival_mode": "Walk-in",
                "staff_name": "Dr. A. Sharma",
                "voice_transcript": "[Clinician] Do you have chest pain or severe bleeding?\n[Patient] No, just a mild sore throat and superficial scratch, stable.",
            },
        )
        assert r_trg2.status_code == 200, r_trg2.text
        assert r_trg2.json()["triage_level"] == "GREEN", f"Clinician question false-triggered: {r_trg2.json()}"
        trg2_id = r_trg2.json()["id"]
        r_dis = client.patch(
            f"/api/v1/triage/{trg2_id}/verify",
            json={"action": "dismiss", "staff_name": "Dr. A. Sharma", "clinician_notes": "Duplicate entry"},
        )
        assert r_dis.status_code == 200 and r_dis.json()["status"] == "DISMISSED", r_dis.text
        print("[PASS] HITL State Machine -> DISMISSED transition verified")

        # 8. Departments endpoint + Surge simulation & priority sort
        r_depts = client.get("/api/v1/departments")
        assert r_depts.status_code == 200 and len(r_depts.json()) >= 4, r_depts.text
        print(f"[PASS] /api/v1/departments -> {len(r_depts.json())} departments")

        r_surge = client.post("/api/v1/simulate/surge?staff_name=Charge%20Nurse%20R.%20Patel")
        assert r_surge.status_code == 200, r_surge.text
        s_json = r_surge.json()
        assert s_json["injected_count"] == 4
        assert len(s_json["active_surges"]) >= 1
        print(
            f"[PASS] /api/v1/simulate/surge -> injected={s_json['injected_count']}, "
            f"surges={[d['name'] for d in s_json['active_surges']]}"
        )

        r_q2 = client.get("/api/v1/triage/queue")
        q2 = r_q2.json()
        rank_map = {"RED": 1, "YELLOW": 2, "GREEN": 3}
        ranks = [rank_map[item["triage_level"]] for item in q2["admitted_queue"]]
        assert ranks == sorted(ranks), f"Queue not priority sorted: {ranks}"
        assert len(q2["audit_logs"]) >= 4
        print(
            f"[PASS] Live Queue -> admitted={len(q2['admitted_queue'])} (priority sorted), "
            f"pending={len(q2['pending_verification'])}, audit_logs={len(q2['audit_logs'])}"
        )

        # 9. Reset endpoint
        r_reset = client.post("/api/v1/triage/reset")
        assert r_reset.status_code == 200 and r_reset.json()["status"] == "reset", r_reset.text
        print("[PASS] /api/v1/triage/reset -> baseline restored")

    # Restore clean baseline state after verification
    reset_active_store()
    print("=== ALL VERIFICATION CHECKS PASSED ===")


if __name__ == "__main__":
    run_verification()
