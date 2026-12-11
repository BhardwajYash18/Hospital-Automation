---
trigger: always_on
description: Automatically load and apply all workspace and installed skills (including Impeccable and Caveman) on every prompt in HospitalAutomation.
---

# Always Apply Workspace & Installed Skills

On every user prompt and across every edit, command, and verification step in this repository:

1. Scan `.agent/skills/`, `.agents/skills/`, and `C:\Users\YASH\.agents\skills\` for `SKILL.md` files if they are not already loaded in the current session.
2. Read and strictly enforce all applicable skill rules before responding or editing code, including:
   - `caveman`: terse, answer-first replies with zero fluff while preserving exact code, paths, numbers, and errors.
   - `impeccable`: read `reference/craft-floor.md` before UI edits and preserve high-craft, accessible clinical dashboard quality.
   - `ui-ux-pro-max`: enforce contrast, responsive layout, tabular numerals, focus states, and semantic feedback on frontend work.
   - `ponytail`: make the smallest complete change with zero bloat or unrequested abstractions, and note any skipped checks.
   - `unslop`: keep copy direct, active-voice, straight-quoted, and free of AI filler.
   - `brainstorming`: inspect existing code and align open decisions before non-trivial new work.
3. Do not treat `always-use-skills.md` as optional: follow these skills continuously throughout every session unless the user explicitly switches them off.
