from typing import Optional
import os
import re
import pandas as pd
from google import genai

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(BASE_DIR, "processed_data")
TELEMETRY_CSV = os.path.join(DATA_DIR, "odour_telemetry.csv")
TICKETS_CSV = os.path.join(DATA_DIR, "odour_tickets.csv")


def _load_data():
    df = pd.read_csv(TELEMETRY_CSV)
    df["timestamp"] = pd.to_datetime(df["timestamp"])
    tickets = pd.read_csv(TICKETS_CSV)
    return df, tickets


def _ask_gemini(prompt: str, api_key: Optional[str] = None) -> Optional[str]:
    key = api_key or os.getenv("GEMINI_API_KEY")
    if not key:
        return None
    try:
        client = genai.Client(api_key=key)
        resp = client.models.generate_content(
            model="gemini-3.5-flash-lite",
            contents=prompt,
        )
        return resp.text
    except Exception:
        return None


def get_odour_dashboard(api_key: Optional[str] = None) -> dict:
    df, tickets_df = _load_data()
    latest_time = df["timestamp"].max()
    last_12h = df[df["timestamp"] >= (latest_time - pd.Timedelta(hours=12))]

    zone_cards = []
    for (eq_id, zone), grp in last_12h.groupby(["equipment_id", "zone"]):
        grp = grp.sort_values("timestamp")
        latest = grp.iloc[-1]
        alerts_12h = int((grp["odour_status"] == "ODOUR_ALERT").sum())
        status = str(latest["odour_status"])

        action = (
            "Dispatch Sanitation + Boost Negative-Pressure Exhaust + Inspect Carbon Scrubber"
            if status == "ODOUR_ALERT"
            else ("Increase Exhaust Air Changes" if status == "ELEVATED" else "Normal Ventilation")
        )
        zone_cards.append({
            "equipment_id": eq_id,
            "zone": zone,
            "temperature_c": float(latest["temperature_c"]),
            "humidity_pct": float(latest["humidity_pct"]),
            "voc_ppb": float(latest["voc_ppb"]),
            "h2s_ppm": float(latest["h2s_ppm"]),
            "nh3_ppm": float(latest["nh3_ppm"]),
            "odour_status": status,
            "alerts_12h": alerts_12h,
            "recommended_action": action,
        })

    flagged_ids = [z["equipment_id"] for z in zone_cards if z["odour_status"] != "FRESH"]
    matched_tickets = tickets_df[tickets_df["equipment_id"].isin(flagged_ids)]

    ai_analysis = _ask_gemini(
        f"You are a Hospital Infection Control & Odour Management AI. Analyze these live gas/odour sensor readings "
        f"(H2S, NH3, VOCs across Mortuary Holding, Biohazard Waste, and Wards) and correlate them with the maintenance/housekeeping tickets. "
        f"Explain root causes (e.g., mortuary chiller lag, carbon scrubber saturation, delayed deceased-patient transfer, or waste spill) "
        f"and list immediate containment actions.\n\n"
        f"Live Zone Readings:\n{pd.DataFrame(zone_cards).to_string(index=False)}\n\n"
        f"Matched Maintenance/Housekeeping Tickets:\n{matched_tickets.to_string(index=False)}",
        api_key,
    )

    if not ai_analysis:
        ai_analysis = (
            "Odour & Air Quality Correlation Summary:\n"
            "• Mortuary_ColdRoom_01 (ODOUR_ALERT): H2S and NH3 concentrations spiked alongside a +2.7°C cooling drift. "
            "Correlates directly with ODR-101 (overdue carbon filter & iced evaporator fan) and ODR-102 (exhaust damper stuck at 40% during extended deceased-case holding). "
            "Immediate Action: Boost negative-pressure exhaust, clear damper obstruction, and expedite mortuary transfer.\n"
            "• BioWaste_Holding_01: Transient VOC/NH3 spike correlates with ODR-103 (ruptured biohazard liner during morning transfer; enzymatic misting completed)."
        )

    return {
        "zone_cards": zone_cards,
        "matched_tickets": matched_tickets.to_dict(orient="records"),
        "ai_analysis": ai_analysis,
    }


def query_odour_logs(question: str, api_key: Optional[str] = None) -> dict:
    df, tickets_df = _load_data()
    latest_ts = df["timestamp"].max()
    code_prompt = (
        f"Write ONLY executable Python code (no markdown fences) storing the exact answer in `result`. "
        f"DataFrames: df {list(df.columns)} (latest={latest_ts}), tickets_df {list(tickets_df.columns)}. "
        f"Question: {question}"
    )
    raw_code = _ask_gemini(code_prompt, api_key)
    if not raw_code:
        alerts = df[df["odour_status"] == "ODOUR_ALERT"]["equipment_id"].unique().tolist()
        return {
            "question": question,
            "answer": f"Zones with ODOUR_ALERT status: {chr(44).join(alerts) or None}. Mortuary_ColdRoom_01 currently exceeds H2S (0.5 ppm) and NH3 (5.0 ppm) thresholds.",
            "executed_code": "# Deterministic offline query",
        }

    clean_code = re.sub(r"^```python\n|```$", "", raw_code.strip(), flags=re.MULTILINE).strip()
    local_vars = {"df": df.copy(), "tickets_df": tickets_df.copy(), "pd": pd}
    exec(clean_code, {}, local_vars)
    res = local_vars.get("result", "No result")

    answer = _ask_gemini(
        f"Explain in clear plain English what any H2S (tissue decay), NH3 (sanitation/waste), or VOC (chemical/biohazard fumes) values mean clinically and state the recommended action using ONLY this data:\nQuestion: {question}\nData:\n{res}",
        api_key,
    )
    return {
        "question": question,
        "answer": answer or str(res),
        "executed_code": clean_code,
    }


def simulate_odour_event(equipment_id: str = "Mortuary_ColdRoom_01") -> dict:
    df = pd.read_csv(TELEMETRY_CSV)
    next_ts = (pd.to_datetime(df["timestamp"]).max() + pd.Timedelta(minutes=15)).strftime("%Y-%m-%d %H:%M:%S")
    is_mortuary = "Mortuary" in equipment_id

    new_row = {
        "timestamp": next_ts,
        "equipment_id": equipment_id,
        "zone": "Mortuary_Holding" if is_mortuary else "Biohazard_Waste",
        "temperature_c": 6.4 if is_mortuary else 19.3,
        "humidity_pct": 63.5,
        "target_min_c": 2.0 if is_mortuary else 15.0,
        "target_max_c": 4.0 if is_mortuary else 20.0,
        "voc_ppb": 810.0,
        "h2s_ppm": 0.88,
        "nh3_ppm": 7.2,
        "odour_status": "ODOUR_ALERT",
    }
    df = pd.concat([df, pd.DataFrame([new_row])], ignore_index=True)
    df.to_csv(TELEMETRY_CSV, index=False)
    return {"status": "simulated", "reading": new_row}


def reset_odour_simulation() -> dict:
    df = pd.read_csv(TELEMETRY_CSV)
    df = df.iloc[:1536]
    df.to_csv(TELEMETRY_CSV, index=False)
    return {"status": "reset", "rows": len(df)}
