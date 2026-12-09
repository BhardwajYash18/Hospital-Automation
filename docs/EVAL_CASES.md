# Synthetic Evaluation & Day 15 Demo Cases (`docs/EVAL_CASES.md`)

All evaluation cases below use **100% synthetic identifiers** and define exact inputs, SQLite baseline records, and expected JSON outputs for automated QA (Days 5–14) and the **Day 15 Live Demo**.

Every cross-check feature includes **at least one `Green` (zero-discrepancy) test case** alongside `Red`/`Amber` discrepancy cases to verify that the system does not over-trigger false alarms.

---

## 1. Voice + Text Evaluation Cases (`/api/voice/*`)

### `EVAL-V1` — Order-to-Action Tracker: Critical Medication & Discharge Conflict (`Red`)
- **Endpoint:** `POST /api/voice/order-tracker`
- **Sample ID:** `voice_order_mismatch_01`
- **SQLite Baseline (`patient_orders`):**
  - `order_id`: `"ORD-2026-1042"`
  - `patient_id`: `"PT-SYN-041"` (`"Bed 14B - Male, 62y"`, `"Ward 3B (Cardiology)"`)
  - `order_summary`: `"Continue IV Heparin infusion 24h; repeat troponin at 10:00; bedside Echo prior to discharge."`
  - `priority`: `"STAT"`, `status`: `"In Progress"`
- **Synthetic Audio Script (`speaker_role: "Resident MD"`):**
  > *"For Bed 14B, PT-SYN-041, stop the IV heparin drip immediately and prep the patient for 2 PM discharge on oral meds only."*
- **Expected JSON Output (Key Assertions):**
  - `severity`: `"Red"`
  - `status`: `"Discrepancy Detected"`
  - `discrepancies`: `>= 2` entries (IV Heparin infusion active vs verbal stop; Discharge readiness vs pending troponin/Echo)
  - `alerts` table: New row inserted with `severity = "Red"`, `resolved = 0`, `source_reference = "ORD-2026-1042"`.

---

### `EVAL-V2` — Order-to-Action Tracker: Aligned Verbal Round (`Green` — No Discrepancy)
- **Endpoint:** `POST /api/voice/order-tracker`
- **Sample ID:** `voice_order_match_01`
- **SQLite Baseline (`patient_orders`):**
  - `order_id`: `"ORD-2026-1045"`
  - `patient_id`: `"PT-SYN-052"` (`"Bed 08A - Female, 54y"`, `"Ward 2A (General Medicine)"`)
  - `order_summary`: `"Administer morning Amlodipine 5mg PO; record 08:00 vitals; ambulation physiotherapy at 15:00."`
  - `priority`: `"Routine"`, `status`: `"In Progress"`
- **Synthetic Audio Script (`speaker_role: "Duty Nurse"`):**
  > *"Bed 08A, PT-SYN-052: morning Amlodipine 5 milligram given orally, 08:00 vitals charted, and physiotherapy ambulation is scheduled for 3 PM."*
- **Expected JSON Output (Key Assertions):**
  - `severity`: `"Green"`
  - `status`: `"Verified Match"`
  - `discrepancies`: `[]` (empty array)
  - `recommended_action`: Confirms verbal round matches `ORD-2026-1045` with no discrepancies.
  - `alerts` table: New row inserted with `severity = "Green"`, `source_reference = "ORD-2026-1045"`.

---

### `EVAL-V3` — Ward Rounds Handoff Summarization & Triage Q&A
- **Step A (`POST /api/voice/handoff`):**
  - **Sample ID:** `voice_handoff_01`, `ward: "Ward 3B (Cardiology)"`, `shift_label: "Morning 07:00-15:00"`, `speaker_role: "Charge Nurse"`
  - **Synthetic Audio Script:** *"Morning handoff for Ward 3B. Bed 14B PT-SYN-041 had mild overnight chest tightness, resting ECG unchanged, BP 102/64. Hold morning beta-blocker pending MD BP check and draw repeat troponin at 10:00."*
  - **Expected Assertions:** Valid `isbar` object populated (`identification`, `situation`, `background`, `assessment`, `recommendation`), `critical_flags` contains beta-blocker hold, and `log_id` persisted in `voice_logs`.
- **Step B (`POST /api/voice/query`):**
  - **Input:** `question: "Why was the morning beta-blocker held for Bed 14B?"`, `ward: "Ward 3B (Cardiology)"`
  - **Expected Assertions:** `answer` references borderline BP (`102/64`) and pending MD review; `cited_logs` includes the `log_id` from Step A; `confidence >= 0.85`.

---

## 2. Image + Text Evaluation Cases (`/api/image/*`)

### `EVAL-I1` — Discrepancy & Condition Spotter: Shortage & Damaged Packaging (`Amber`)
- **Endpoint:** `POST /api/image/spotter`
- **Sample ID:** `img_shelf_mismatch_01`
- **SQLite Baseline (`supply_requisitions`):**
  - `requisition_id`: `"REQ-2026-309"`, `location_code`: `"STORE-ICU-A2"`
  - `expected_items`: `[{"sku": "SAL-500", "item_name": "Sterile Saline 500ml", "expected_qty": 20}, {"sku": "PPE-N95", "item_name": "N95 Respirator Box (20-pack)", "expected_qty": 5}]`
  - `condition_standard`: `"Boxes sealed, dry, upright, and barcode labels facing forward"`
- **Synthetic Photo Content:** Shelf showing **14 bottles** of Sterile Saline 500ml and **5 boxes** of N95 respirators where the top N95 carton is visibly crushed/water-stained.
- **Expected JSON Output (Key Assertions):**
  - `severity`: `"Amber"`
  - `status`: `"Discrepancy & Condition Issue"`
  - `observed_items`: Sterile Saline `observed_qty: 14, variance: -6`; N95 box `variance: 0` with damaged condition note.
  - `condition_violations`: Non-empty list flagging crushed/water-stained carton.
  - `alerts` table: New row inserted with `severity = "Amber"`, `source_reference = "REQ-2026-309"`.

---

### `EVAL-I2` — Discrepancy & Condition Spotter: Exact Count & Condition Match (`Green` — No Discrepancy)
- **Endpoint:** `POST /api/image/spotter`
- **Sample ID:** `img_shelf_match_01`
- **SQLite Baseline (`supply_requisitions`):**
  - `requisition_id`: `"REQ-2026-312"`, `location_code`: `"WARD-2A-MEDCAB"`
  - `expected_items`: `[{"sku": "RL-500", "item_name": "Ringer Lactate 500ml", "expected_qty": 10}, {"sku": "IV-SET", "item_name": "Sterile IV Infusion Set", "expected_qty": 4}]`
  - `condition_standard`: `"Clean dry tray, intact seals, labels forward"`
- **Synthetic Photo Content:** Clean medication bin showing exactly **10 intact Ringer Lactate 500ml** bags and **4 sealed Sterile IV Infusion Sets** neatly arranged with labels visible.
- **Expected JSON Output (Key Assertions):**
  - `severity`: `"Green"`
  - `status`: `"Verified Match"`
  - `observed_items`: Both items have `variance: 0`
  - `condition_violations`: `[]`
  - `alerts` table: New row inserted with `severity = "Green"`, `source_reference = "REQ-2026-312"`.

---

### `EVAL-I3` — Form & Inventory Digitizer: Illegible Handwriting Edge Case
- **Endpoint:** `POST /api/image/digitize`
- **Sample ID:** `img_form_intake_01`
- **Input:** `document_type: "intake_form"` with synthetic scanned OPD form where `Synthetic Patient ID: PT-SYN-118`, `BP: 128/82`, and `Chief Complaint: Right ankle swelling` are legible, but the `Allergies` line is obscured by an ink smudge.
- **Expected JSON Output (Key Assertions):**
  - `requires_manual_verification`: `true`
  - `line_items` includes `Allergies` with `legibility: "Illegible"` and `value` starting with `"[ILLEGIBLE"` (zero guessed allergy text).
  - `confidence`: `< 0.90` (reflecting partial illegibility).

---

## 3. Video + Text Evaluation Cases (`/api/video/*`)

### `EVAL-VDO1` — Bottleneck & Resource Correlator: Unstaffed Counters & Overflow (`Red`)
- **Endpoint:** `POST /api/video/correlator`
- **Sample ID:** `vid_opd_bottleneck_01`
- **SQLite Baseline (`opd_counter_logs`):**
  - `counter_log_id`: `"OPD-2026-0512"`, `zone_id`: `"OPD-WAIT-MAIN"`
  - `active_counters`: `3`, `total_counters`: `3`, `tokens_issued`: `42`, `tokens_served`: `38`, `reported_avg_wait_mins`: `8.5`
- **Synthetic Video Clip (30s):** Waiting hall with ~24 people waiting (several standing along the wall), only **1 of 3 counters** visibly staffed while Counters 2 and 3 sit empty.
- **Expected JSON Output (Key Assertions):**
  - `severity`: `"Red"`
  - `status`: `"Bottleneck & Log Mismatch"`
  - `video_metrics.observed_active_counters`: `1` (vs logged `3`)
  - `video_metrics.congestion_level`: `"High"`
  - `discrepancies`: Non-empty list explaining unstaffed counters + queue overflow vs digital log.
  - `alerts` table: New row inserted with `severity = "Red"`, `source_reference = "OPD-2026-0512"`.

---

### `EVAL-VDO2` — Bottleneck & Resource Correlator: Orderly Lab Queue (`Green` — No Discrepancy)
- **Endpoint:** `POST /api/video/correlator`
- **Sample ID:** `vid_opd_normal_01`
- **SQLite Baseline (`opd_counter_logs`):**
  - `counter_log_id`: `"OPD-2026-0519"`, `zone_id`: `"LAB-SAMPLE-1"`
  - `active_counters`: `2`, `total_counters`: `2`, `tokens_issued`: `18`, `tokens_served`: `17`, `reported_avg_wait_mins`: `6.0`
- **Synthetic Video Clip (25s):** Lab sample collection area showing 4 seated patients, **2 of 2 counters** actively staffed with smooth turnover and clear walkways.
- **Expected JSON Output (Key Assertions):**
  - `severity`: `"Green"`
  - `status`: `"Normal Flow"`
  - `video_metrics.observed_active_counters`: `2` (matches logged `2`)
  - `video_metrics.congestion_level`: `"Low"`
  - `discrepancies`: `[]`
  - `alerts` table: New row inserted with `severity = "Green"`, `source_reference = "OPD-2026-0519"`.

---

### `EVAL-VDO3` — Flow & Safety Footage Q&A: Corridor Fire-Exit Obstruction
- **Endpoint:** `POST /api/video/query`
- **Sample ID:** `vid_corridor_01`
- **Input:** `question: "Is the emergency exit corridor clear throughout the clip?"`, `zone_id: "CORR-ER-EAST"`
- **Synthetic Video Clip (30s):** Corridor clear from `00:00-00:07`, then an unattended linen cart is left beside Emergency Exit B from `00:08-00:24`.
- **Expected JSON Output (Key Assertions):**
  - `answer`: Explicitly states `"No"` and cites the unattended cart beside Emergency Exit B.
  - `timestamps`: Includes an entry covering roughly `00:08` to `00:24`.
  - `safety_hazards`: Non-empty list flagging corridor/exit obstruction.

---

## 4. Day 15 Live Demo Checklist

1. Start FastAPI (`uvicorn app.main:app --reload --port 8000`) and Vite (`npm run dev`).
2. Click **"Load Sample Data"** in the top bar -> confirm `Overview & Alerts` populates KPI counts.
3. Run **`EVAL-V1`** (`Red` Voice mismatch) -> switch to `Overview & Alerts` -> verify new `Red` card -> click **"Mark Reviewed"** as `Duty Nurse`.
4. Run **`EVAL-I1`** (`Amber` Shelf discrepancy) and **`EVAL-I2`** (`Green` Verified match) -> demonstrate variance calculation and zero false positives.
5. Run **`EVAL-VDO1`** (`Red` OPD Bottleneck) -> show video-vs-SQLite `opd_counter_logs` correlation -> finish with **`EVAL-VDO2`** (`Green` Normal Flow).
