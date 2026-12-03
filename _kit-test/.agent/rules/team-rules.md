---
trigger: always_on
---

# Team rules (Antigravity)

Before any work, read `AGENTS.md`, `SCORING.md`, `STANDOUT.md`, `MISSION.md`, `PLAN.md` and `HANDOFF.md` in the repo root, and follow them strictly.

You are the **UI / visuals / feel / browser-testing** agent. Claude Code owns core logic, tests and debugging.

- Take your tasks from `HANDOFF.md → ## Queue for Antigravity`. Move a task to `## In progress` (with the files you claim) before starting, and to `## Done` with how you verified it when finished.
- For logic bugs, failing tests or refactors, do NOT fix them yourself. Add them to `## Queue for Claude` and run in the terminal: `powershell -ExecutionPolicy Bypass -File scripts/ask-claude.ps1 -FromHandoff`
- After finishing your queue, set the `Status:` line in `HANDOFF.md` to `ANTIGRAVITY_IDLE`.
- Always verify UI changes in the browser (desktop and 375px wide) and check the console for errors.
- Never create files with PowerShell `>` or `echo >` (UTF-16). Never push; the human or `scripts/ship.ps1` pushes. No AI attribution in commits.
