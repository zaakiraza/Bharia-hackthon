---
description: Work through the Antigravity queue in HANDOFF.md
---

1. Read `AGENTS.md`, `SCORING.md`, `STANDOUT.md`, `MISSION.md`, `PLAN.md`, `HANDOFF.md`.
2. Set `Status:` in `HANDOFF.md` to `ANTIGRAVITY_WORKING`.
3. For each item under `## Queue for Antigravity`, top to bottom:
   a. Move it to `## In progress` with the files you will touch.
   b. Implement it with the smallest change that works.
   c. Verify in the browser at desktop width and 375px width. Console must be clean.
   d. Move it to `## Done` as `- [antigravity] what changed — how verified`.
4. Anything that is logic, tests or a bug outside the UI: add it to `## Queue for Claude` and run `powershell -ExecutionPolicy Bypass -File scripts/ask-claude.ps1 -FromHandoff` in the terminal.
5. When the queue is empty, set `Status:` to `ANTIGRAVITY_IDLE`.
