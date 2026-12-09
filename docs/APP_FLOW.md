# Application User Flow & UI Specification (`docs/APP_FLOW.md`)

**MedPulse Multimodal** uses a single-page React (Vite) + Tailwind CSS + Lucide workspace with **4 primary tabs**, a persistent **Role Switcher**, and **one-click "Load Sample Data"** demo controls.

---

## 1. Persistent Global Shell

### Top Navigation Bar
- **Left:** MedPulse Multimodal wordmark + `Activity` (Lucide) icon + synthetic-mode pill (`"Synthetic Demo Data Only"`).
- **Center / Tab Bar:** 4 workspace tabs:
  1. `Overview & Alerts` (`LayoutDashboard` icon + open `Red`/`Amber` badge count)
  2. `Voice & Triage` (`Mic` icon)
  3. `Forms & Stores` (`FileImage` icon)
  4. `Flow & Safety` (`Video` icon)
- **Right Controls:**
  - **Backend Status Dot:** Polls `GET /api/health` on load (`Green` = Connected + Gemini Ready, `Red` = Offline/Unconfigured).
  - **Role Switcher Dropdown** (no login/auth):
    - `Duty Nurse` (default)
    - `Triage Coordinator`
    - `Stores Officer`
    - `Medical Superintendent`
  - **Global "Load Sample Data" Button** (`Database` icon): Calls `POST /api/alerts/seed-sample` to seed SQLite baseline orders, requisitions, counter logs, voice logs, and initial alerts, then refreshes the active tab.

### Persistent Disclaimer Footer
> *"Academic Prototype — Synthetic Data Only. AI outputs are advisory and require human verification via 'Mark Reviewed' before any operational action."*

---

## 2. Tab 1: `Overview & Alerts`

**Primary Goal:** Unified command center for viewing cross-modal operational alerts (`Red` / `Amber` / `Green`), filtering by severity/modality, and closing the human-in-the-loop audit loop.

### Layout & Components
1. **KPI Summary Strip** (populated by `GET /api/alerts/summary`):
   - **Open Critical (`Red`)** card
   - **Open Warnings (`Amber`)** card
   - **Verified Matches (`Green`)** card
   - **Reviewed / Resolved** count card
2. **Filter Bar:**
   - Modality chips: `All` | `Voice` | `Image` | `Video`
   - Severity chips: `All` | `Red` | `Amber` | `Green`
   - Status toggle: `Open Only` (default) | `Reviewed` | `All`
3. **Color-Coded Alert Feed** (populated by `GET /api/alerts`):
   - Each **Alert Card** displays:
     - Left color border + pill (`Red`, `Amber`, `Green`)
     - Modality badge (`voice` / `image` / `video`) + `alert_code` + timestamp
     - `title` & `summary`
     - `source_reference` chip (e.g., `ORD-2026-1042`, `REQ-2026-309`, `OPD-2026-0512`)
     - Expandable **Evidence Details** (`evidence` JSON items)
     - **Recommended Action** callout box + **AI Confidence** pill (e.g., `95%`)
     - **"Mark Reviewed" Button** (disabled/replaced with `"Reviewed by <role> at <time>"` badge once `resolved === true`).
4. **"Mark Reviewed" Action Flow:**
   - Clicking **"Mark Reviewed"** opens a compact inline drawer/modal showing the currently selected **Role Switcher** persona (`resolved_by_role`) and an optional `resolution_note` input.
   - Confirming calls `PATCH /api/alerts/{alert_id}/resolve`, updates the card state immediately, and decrements the KPI open counter.
5. **Empty State:**
   - If SQLite has zero alerts, displays a clean card prompting the user to click **"Load Sample Data"** or run a cross-check in any modality tab.

---

## 3. Tab 2: `Voice & Triage` (Voice + Text)

**Primary Goal:** Run the 3 Voice+Text workflows against ward round, handoff, and triage audio.

### Mode Selector (3 Sub-Cards / Pills inside Tab)
1. **Shift & Triage Query Bot** (`POST /api/voice/query`)
2. **Ward Rounds & Handoff Notes** (`POST /api/voice/handoff`)
3. **Order-to-Action Tracker** (`POST /api/voice/order-tracker`)

### Shared Input Panel (Left Column)
- **Audio Dropzone:** Accepts `.wav`, `.mp3`, `.m4a`, `.ogg`, `.webm` (`<= 15 MB`) with an inline HTML5 `<audio controls>` preview player once selected.
- **One-Click Sample Buttons:**
  - `"Load Sample: Triage Query Audio"` (`sample_id="voice_triage_01"`)
  - `"Load Sample: Ward 3B Handoff"` (`sample_id="voice_handoff_01"`)
  - `"Load Sample: Order Mismatch (Red)"` (`sample_id="voice_order_mismatch_01"`)
  - `"Load Sample: Order Match (Green)"` (`sample_id="voice_order_match_01"`)
- **Context Controls (by active mode):**
  - *Query Bot:* `question` textarea + optional `ward` filter.
  - *Handoff Notes:* `ward` input + `shift_label` selector + auto-filled `speaker_role` from Role Switcher.
  - *Order Tracker:* `order_id` dropdown populated from `GET /api/voice/orders` (shows patient alias, order summary, and checklist preview).

### Upload & Result States (Right Column)
- **Idle:** Instructions + recent `voice_logs` list from `GET /api/voice/orders`.
- **Uploading / Analyzing:** Disabled submit button, pulsing `Loader2` spinner (`"Analyzing audio with Gemini 2.5 Flash..."`).
- **Success:**
  - *Query Bot:* Answer card, clickable `cited_logs` badges, `follow_up_actions` checklist, confidence pill.
  - *Handoff Notes:* Collapsible verbatim transcript + 5-block **ISBAR** grid + prioritized `action_items` table + `critical_flags` banner.
  - *Order Tracker:* Color-coded **Red / Amber / Green** result banner, side-by-side `verbal_instruction` vs `digital_order_state` discrepancy table, and `"View in Overview & Alerts"` link.
- **Error:** Inline red alert banner displaying `error.message` (e.g., unsupported audio format or >15 MB).

---

## 4. Tab 3: `Forms & Stores` (Image + Text)

**Primary Goal:** Run the 3 Image+Text workflows on medication labels, paper intake forms, and supply shelf/room photos.

### Mode Selector
1. **Document & Visual Ops Assistant** (`POST /api/image/query`)
2. **Form & Inventory Digitizer** (`POST /api/image/digitize`)
3. **Discrepancy & Condition Spotter** (`POST /api/image/spotter`)

### Shared Input Panel (Left Column)
- **Image Dropzone:** Accepts `.jpg`, `.jpeg`, `.png`, `.webp` (`<= 10 MB`) with instant thumbnail preview.
- **One-Click Sample Buttons:**
  - `"Load Sample: Med Vial Label"` (`sample_id="img_label_01"`)
  - `"Load Sample: Smudged Intake Form"` (`sample_id="img_form_intake_01"`)
  - `"Load Sample: ICU Shelf Mismatch (Amber)"` (`sample_id="img_shelf_mismatch_01"`)
  - `"Load Sample: Ward Med Bin Match (Green)"` (`sample_id="img_shelf_match_01"`)
- **Context Controls (by active mode):**
  - *Visual Q&A:* `question` input + `context_type` dropdown.
  - *Form Digitizer:* `document_type` selector (`intake_form` | `inventory_sheet` | `medication_chart`).
  - *Discrepancy Spotter:* `requisition_id` dropdown populated from `GET /api/image/requisitions` (displays expected SKU quantities & `condition_standard` preview).

### Upload & Result States (Right Column)
- **Analyzing:** Skeleton loader + `"Inspecting image with Gemini 2.5 Flash..."`.
- **Success:**
  - *Visual Q&A:* Direct answer + extracted key-value entities + `safety_flags` / `illegible_regions` warning pills.
  - *Form Digitizer:* Structured metadata header + extracted `line_items` table with `Clear` (green), `Uncertain` (amber), and `Illegible` (red) badges + `"Manual Verification Required"` banner when `requires_manual_verification === true`.
  - *Discrepancy Spotter:* Color-coded **Red / Amber / Green** card, item-by-item variance table (`expected_qty` vs `observed_qty` vs `variance`), `condition_violations` list, and link to Overview & Alerts.

---

## 5. Tab 4: `Flow & Safety` (Video + Text)

**Primary Goal:** Run the 3 Video+Text workflows on corridor, waiting-room, and lab sample counter clips.

### Mode Selector
1. **Flow & Safety Footage Q&A** (`POST /api/video/query`)
2. **Daily Operations Highlight Reel** (`POST /api/video/highlights`)
3. **Bottleneck & Resource Correlator** (`POST /api/video/correlator`)

### Shared Input Panel (Left Column)
- **Video Dropzone:** Accepts `.mp4`, `.webm`, `.mov` (`<= 30 MB`) with an inline `<video controls>` player.
- **One-Click Sample Buttons:**
  - `"Load Sample: ER Corridor Cart Hazard"` (`sample_id="vid_corridor_01"`)
  - `"Load Sample: OPD Morning Rush"` (`sample_id="vid_opd_rush_01"`)
  - `"Load Sample: OPD Bottleneck Mismatch (Red)"` (`sample_id="vid_opd_bottleneck_01"`)
  - `"Load Sample: Lab Counter Normal Flow (Green)"` (`sample_id="vid_opd_normal_01"`)
- **Context Controls (by active mode):**
  - *Footage Q&A:* `question` input + optional `zone_id`.
  - *Highlight Reel:* `zone_id` + `shift_label`.
  - *Bottleneck Correlator:* `counter_log_id` dropdown populated from `GET /api/video/counter-logs` (shows `active_counters / total_counters`, `tokens_issued / tokens_served`, and `reported_avg_wait_mins`).

### Upload & Result States (Right Column)
- **Analyzing:** Progress message (`"Uploading & analyzing video clip (10-25s)..."`).
- **Success:**
  - *Footage Q&A:* Answer + clickable `MM:SS-MM:SS` timestamp chips + `safety_hazards` alert list.
  - *Highlight Reel:* `executive_summary` card + `peak_occupancy_estimate` badge + chronological vertical timeline (`timeline_events`).
  - *Bottleneck Correlator:* Color-coded **Red / Amber / Green** card comparing **Observed Video Metrics** vs **Logged Counter Metrics**, discrepancy callouts, and recommended staffing action.
