import io
import os
import numpy as np
import pandas as pd
from fastapi import APIRouter, UploadFile, File
from pydantic import BaseModel

router = APIRouter(prefix="/api/v1/odour", tags=["odour"])
BASE_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "processed_data")
CSV_PATH = os.path.join(BASE_DIR, "odour_telemetry.csv")
TICKETS_PATH = os.path.join(BASE_DIR, "odour_tickets.csv")

class SimulateRequest(BaseModel):
    equipment_id: str = "Mortuary_ColdRoom_01"

class SyntheticGenRequest(BaseModel):
    scenario: str = "mortuary_decay"
    hours: int = 24

class OdourQARequest(BaseModel):
    question: str

def _get_action(row):
    if row["h2s_ppm"] > 0.50:
        return "Inspect cold-room compressor & activate carbon scrubber immediately."
    if row["nh3_ppm"] > 5.0:
        return "Dispatch bio-waste team to seal containers & boost exhaust ACH."
    if row["voc_ppb"] > 500:
        return "Check for chemical/solvent spill & increase fresh-air intake."
    return "Normal air quality. Continue routine 15-min monitoring."

@router.post("/simulate")
async def simulate_spike(req: SimulateRequest):
    df = pd.read_csv(CSV_PATH)
    mask = df["equipment_id"] == req.equipment_id
    if mask.any():
        idx = df[mask].index[-1]
        df.loc[idx, ["h2s_ppm", "nh3_ppm", "voc_ppb", "temperature_c", "odour_status"]] = [0.84, 5.8, 640.0, 6.9, "ODOUR_ALERT"]
        df.to_csv(CSV_PATH, index=False)
    return {"status": "simulated", "equipment_id": req.equipment_id}

@router.post("/reset")
async def reset_telemetry():
    df = pd.read_csv(CSV_PATH)
    df["h2s_ppm"] = 0.04
    df["nh3_ppm"] = 1.2
    df["voc_ppb"] = 165.0
    df["odour_status"] = "FRESH"
    df.to_csv(CSV_PATH, index=False)
    return {"status": "reset"}

@router.post("/upload-csv")
async def upload_odour_csv(file: UploadFile = File(...)):
    raw = pd.read_csv(io.BytesIO(await file.read()))
    cols = {c.lower().strip(): c for c in raw.columns}
    pick = lambda keys, d=None: next((raw[cols[k]] for k in keys if k in cols), d)
    ts = pick(["timestamp", "date", "datetime", "time", "ts"])
    if ts is None:
        ts = pd.date_range(end=pd.Timestamp.now(), periods=len(raw), freq="15min").strftime("%Y-%m-%d %H:%M:%S")
    df = pd.DataFrame({
        "timestamp": pd.to_datetime(ts, errors="coerce").fillna(pd.Timestamp.now()).dt.strftime("%Y-%m-%d %H:%M:%S"),
        "equipment_id": pick(["equipment_id", "sensor_id", "room_id", "room", "loc"], "Uploaded_Sensor_01"),
        "zone": pick(["zone", "area", "department"], "Uploaded_Clinical_Zone"),
        "temperature_c": pd.to_numeric(pick(["temperature_c", "temperature", "temp", "t"], 20.0), errors="coerce").fillna(20.0).round(2),
        "humidity_pct": pd.to_numeric(pick(["humidity_pct", "humidity", "rh", "h"], 50.0), errors="coerce").fillna(50.0).round(1),
        "voc_ppb": pd.to_numeric(pick(["voc_ppb", "voc", "tvoc"], 150.0), errors="coerce").fillna(150.0).round(1),
        "h2s_ppm": pd.to_numeric(pick(["h2s_ppm", "h2s"], 0.03), errors="coerce").fillna(0.03).round(3),
        "nh3_ppm": pd.to_numeric(pick(["nh3_ppm", "nh3"], 1.1), errors="coerce").fillna(1.1).round(2),
    })
    df["odour_status"] = df.apply(lambda r: "ODOUR_ALERT" if (r["h2s_ppm"] > 0.5 or r["nh3_ppm"] > 5.0 or r["voc_ppb"] > 500) else ("ELEVATED" if (r["h2s_ppm"] > 0.25 or r["nh3_ppm"] > 3.0 or r["voc_ppb"] > 350) else "FRESH"), axis=1)
    df.to_csv(CSV_PATH, index=False)
    alerts = df[df["odour_status"] == "ODOUR_ALERT"]
    return {"status": "uploaded", "rows": len(df), "filename": file.filename, "analysis_summary": f"Analyzed {len(df)} rows across {df['equipment_id'].nunique()} sensors ({len(alerts)} alerts; Peak H₂S: {df['h2s_ppm'].max()} ppm, NH₃: {df['nh3_ppm'].max()} ppm, VOC: {df['voc_ppb'].max()} ppb)."}

@router.post("/generate-synthetic")
async def generate_synthetic_odour(req: SyntheticGenRequest):
    periods = max(12, min(req.hours * 4, 384))
    timestamps = pd.date_range(end=pd.Timestamp.now(), periods=periods, freq="15min")
    zones = [("Mortuary_ColdRoom_01", "Mortuary_Holding", 3.1, 0.08, 1.2, 165.0), ("BioWaste_Holding_01", "Biohazard_Waste", 21.2, 0.05, 2.4, 240.0), ("Isolation_Ward_03", "Infectious_Control", 20.5, 0.02, 1.0, 135.0), ("Pathology_Lab_02", "Diagnostics", 19.8, 0.03, 1.4, 195.0)]
    rows = []
    for eq, zn, tb, hb, nb, vb in zones:
        for i, ts in enumerate(timestamps):
            rec = i >= (periods - 6)
            tv = tb + np.random.normal(0, 0.2) + (3.4 if rec and req.scenario in ("mortuary_decay", "multi_zone_crisis") and "Mortuary" in eq else 0)
            hv = hb + np.random.normal(0, 0.01) + (0.72 if rec and req.scenario in ("mortuary_decay", "multi_zone_crisis") and "Mortuary" in eq else 0)
            nv = nb + np.random.normal(0, 0.2) + (5.4 if rec and req.scenario in ("biowaste_spill", "multi_zone_crisis") and "BioWaste" in eq else 0)
            vv = vb + np.random.normal(0, 15.0) + (360.0 if rec and req.scenario in ("mortuary_decay", "multi_zone_crisis") and "Mortuary" in eq else 0) + (580.0 if rec and req.scenario in ("biowaste_spill", "multi_zone_crisis") and "BioWaste" in eq else 0)
            hr, nr, vr = round(max(0.005, float(hv)), 3), round(max(0.2, float(nv)), 2), round(max(80.0, float(vv)), 1)
            st = "ODOUR_ALERT" if (hr > 0.5 or nr > 5.0 or vr > 500) else ("ELEVATED" if (hr > 0.25 or nr > 3.0 or vr > 350) else "FRESH")
            rows.append({"timestamp": ts.strftime("%Y-%m-%d %H:%M:%S"), "equipment_id": eq, "zone": zn, "temperature_c": round(float(tv), 2), "humidity_pct": 51.0, "voc_ppb": vr, "h2s_ppm": hr, "nh3_ppm": nr, "odour_status": st})
    pd.DataFrame(rows).to_csv(CSV_PATH, index=False)
    return {"status": "generated", "scenario": req.scenario, "rows": len(rows)}

@router.post("/qa")
async def ask_odour_qa(req: OdourQARequest):
    df = pd.read_csv(CSV_PATH)
    tickets = pd.read_csv(TICKETS_PATH) if os.path.exists(TICKETS_PATH) else pd.DataFrame()
    q, ql = req.question.strip(), req.question.strip().lower()
    latest = df.sort_values("timestamp").groupby("equipment_id", as_index=False).last()
    matched_eq = [eq for eq in df["equipment_id"].unique() if any(tok in ql for tok in eq.lower().replace("_", " ").split() if len(tok) > 3)]
    sub_df = df[df["equipment_id"].isin(matched_eq)] if matched_eq else df
    sub_latest = latest[latest["equipment_id"].isin(matched_eq)] if matched_eq else latest
    scope = ", ".join(matched_eq) if matched_eq else f"all {df['equipment_id'].nunique()} hospital zones"

    gas_map = {"h2s": ("h2s_ppm", "H₂S", "ppm", 0.50), "sulfide": ("h2s_ppm", "H₂S", "ppm", 0.50), "nh3": ("nh3_ppm", "NH₃", "ppm", 5.0), "ammonia": ("nh3_ppm", "NH₃", "ppm", 5.0), "voc": ("voc_ppb", "VOC", "ppb", 500.0), "temp": ("temperature_c", "Temperature", "°C", 8.0)}
    picked_gas = next((v for k, v in gas_map.items() if k in ql), None)

    if any(w in ql for w in ["hardware", "fault", "sensor", "sanitation", "one-time", "spike"]):
        lines = [f"• {r['equipment_id']}: {len(df[(df['equipment_id']==r['equipment_id']) & (df['odour_status']=='ODOUR_ALERT')])}/{len(df[df['equipment_id']==r['equipment_id']])} alert intervals | Status: {r['odour_status']} → {'Transient sanitation/waste spike' if len(df[(df['equipment_id']==r['equipment_id']) & (df['odour_status']=='ODOUR_ALERT')]) <= 6 else 'Sustained drift — inspect HVAC/compressor hardware'}" for _, r in sub_latest.iterrows()]
        ans = f"Diagnostic Assessment ({scope}):\n" + "\n".join(lines)
    elif picked_gas:
        col, label, unit, thresh = picked_gas
        lines = [f"• {r['equipment_id']}: latest={r[col]} {unit} [{'EXCEEDS LIMIT' if r[col] > thresh else 'Normal'}], avg={df[df['equipment_id']==r['equipment_id']][col].mean():.2f} {unit}, peak={df[df['equipment_id']==r['equipment_id']][col].max()} {unit}" for _, r in sub_latest.iterrows()]
        ans = f"{label} Analysis ({scope}, limit > {thresh} {unit}):\n" + "\n".join(lines)
    elif any(w in ql for w in ["compare", "average", "avg", "table", "all"]):
        lines = [f"• {r['equipment_id']} ({r['zone']}): H₂S={r['h2s_ppm']} ppm | NH₃={r['nh3_ppm']} ppm | VOC={r['voc_ppb']} ppb | Temp={r['temperature_c']}°C [{r['odour_status']}]" for _, r in sub_latest.iterrows()]
        ans = f"Side-by-Side Zone Comparison ({scope}):\n" + "\n".join(lines)
    elif any(w in ql for w in ["ticket", "why", "cause", "explain", "exceed", "alert"]):
        al = sub_latest[sub_latest["odour_status"] == "ODOUR_ALERT"]
        t_txt = "\n".join([f"• {t['ticket_id']} ({t['equipment_id']}): {t['note']}" for _, t in tickets.iterrows()]) if not tickets.empty else "• No open facility tickets."
        ans = (f"No active threshold breaches in {scope}.\n\nFacility Logs:\n{t_txt}" if al.empty else "Threshold Breach Root-Cause Breakdown:\n" + "\n".join([f"• {r['equipment_id']}: H₂S={r['h2s_ppm']} ppm, NH₃={r['nh3_ppm']} ppm, VOC={r['voc_ppb']} ppb, Temp={r['temperature_c']}°C" for _, r in al.iterrows()]) + f"\n\nCorrelated Tickets:\n{t_txt}")
    elif any(w in ql for w in ["safe", "ok", "healthy", "fresh", "normal"]):
        safe = sub_latest[sub_latest["odour_status"] == "FRESH"]["equipment_id"].tolist()
        unsafe = sub_latest[sub_latest["odour_status"] != "FRESH"]["equipment_id"].tolist()
        ans = f"Safety Check ({scope}):\n• Safe/FRESH: {', '.join(safe) or 'None'}\n• Elevated/Alert: {', '.join(unsafe) or 'None'}"
    else:
        th, tn, tv = sub_df.loc[sub_df["h2s_ppm"].idxmax()], sub_df.loc[sub_df["nh3_ppm"].idxmax()], sub_df.loc[sub_df["voc_ppb"].idxmax()]
        al_cnt = len(sub_df[sub_df["odour_status"] == "ODOUR_ALERT"])
        ans = f"Custom Query Analysis for \"{q}\" ({scope}, {len(sub_df)} records):\n• Peak H₂S: {th['h2s_ppm']} ppm in {th['equipment_id']} at {th['timestamp']}\n• Peak NH₃: {tn['nh3_ppm']} ppm in {tn['equipment_id']} at {tn['timestamp']}\n• Peak VOC: {tv['voc_ppb']} ppb in {tv['equipment_id']} at {tv['timestamp']}\n• Alert Frequency: {al_cnt}/{len(sub_df)} intervals ({al_cnt/max(1,len(sub_df))*100:.1f}%)."
    return {"answer": ans}

_DISMISSED_IDS = set()

class AlertActionRequest(BaseModel):
    alert_id: str
    action: str = "approve"

@router.post("/alert-action")
async def odour_alert_action(req: AlertActionRequest):
    _DISMISSED_IDS.add(req.alert_id)
    return {"status": "updated", "alert_id": req.alert_id, "action": req.action}

@router.post("/dashboard")
async def get_odour_dashboard():
    df = pd.read_csv(CSV_PATH)
    latest = df.sort_values("timestamp").groupby("equipment_id", as_index=False).last()
    cards = [{"equipment_id": r["equipment_id"], "zone": r["zone"], "temperature_c": float(r["temperature_c"]), "humidity_pct": float(r.get("humidity_pct", 50.0)), "h2s_ppm": float(r["h2s_ppm"]), "nh3_ppm": float(r["nh3_ppm"]), "voc_ppb": float(r["voc_ppb"]), "odour_status": r["odour_status"], "recommended_action": _get_action(r)} for _, r in latest.iterrows()]
    recent_rows = df.sort_values("timestamp", ascending=False).head(15).to_dict(orient="records")
    breaches = df[df["odour_status"].isin(["ODOUR_ALERT", "ELEVATED"])].sort_values("timestamp", ascending=False)
    alert_history = []
    for _, r in breaches.head(12).iterrows():
        aid = f"{r['equipment_id']}-{r['timestamp']}"
        sev = "CRITICAL" if r["odour_status"] == "ODOUR_ALERT" else "WARNING"
        reasons = [x for x in [f"H2S {r['h2s_ppm']} ppm (>0.50)" if r["h2s_ppm"] > 0.50 else "", f"NH3 {r['nh3_ppm']} ppm (>5.0)" if r["nh3_ppm"] > 5.0 else "", f"VOC {r['voc_ppb']} ppb (>500)" if r["voc_ppb"] > 500 else ""] if x]
        alert_history.append({"id": aid, "severity": sev, "equipment_id": r["equipment_id"], "zone": r["zone"], "timestamp": r["timestamp"], "message": f"{r['equipment_id']} ({r['zone']}) exceeded limits: {', '.join(reasons) or 'Elevated gas drift'}.", "resolved": aid in _DISMISSED_IDS})
    open_alerts = [a for a in alert_history if not a["resolved"]]
    tickets = pd.read_csv(TICKETS_PATH).to_dict(orient="records") if os.path.exists(TICKETS_PATH) else []
    alerts = [c["equipment_id"] for c in cards if c["odour_status"] == "ODOUR_ALERT"]
    analysis = f"CRITICAL ESCALATION in {', '.join(alerts)}: Gas thresholds exceeded (>0.50 ppm H₂S / >5.0 ppm NH₃ / >500 ppb VOC). Cross-referenced with active facility logs." if alerts else "ALL ZONES NOMINAL: H₂S, NH₃, and VOC readings are within safe clinical thresholds across all monitored rooms."
    return {"zone_cards": cards, "matched_tickets": tickets, "ai_analysis": analysis, "alert_history": alert_history, "recent_readings": recent_rows, "digest": {"readings_received": int(len(df)), "alerts_raised": int(len(breaches)), "resolved_count": int(len(_DISMISSED_IDS)), "open_count": int(len(open_alerts))}}
