# AGENTS.md: Team Rule Book (every agent reads this first, every session)

Team: Zakir (lead), Adeeb, Khalil. Two AI agents work in this repo:

| Agent | Owns |
|---|---|
| **Claude Code** | Architecture, core logic, game systems / data flow, debugging, making hidden tests pass, final judging. |
| **Antigravity agent** | UI, visuals, animation, art/sound integration, browser testing, "does it feel good" checks. |

Every other team is also vibe-coding with Claude. Generic output loses. Read `STANDOUT.md`.

## Ground-truth files (keep current)
| File | Purpose |
|---|---|
| `MISSION.md` | Exact story + requirements copied from the mission page. Source of truth. |
| `SCORING.md` | Judge rubric. Every decision is ranked by points. |
| `PLAN.md` | Current plan, ordered by points gained per minute. |
| `HANDOFF.md` | Task queue between agents. Read on start, update on finish. |
| `JUDGE.md` | Latest harsh self-review (written by `scripts/judge.ps1`). |
| `STANDOUT.md` | How we beat other Claude-built entries. |

## Hard rules
1. **Read `MISSION.md` before writing code.** If it is empty, stop and ask the human to paste the mission page.
2. **Node version.** Use whatever `node -v` reports (currently v22) unless a mission says otherwise. Check `package.json` "engines" in the starter repo and follow it.
3. **Push early, push often.** Hidden tests run on every push. A working ugly build pushed beats a beautiful build not pushed. Push with `scripts/ship.ps1 "message"`.
4. **Never push a broken build.** Before every push the app must build/run with zero console errors and existing tests must pass.
5. **Requirements first → then fun/quality → then polish → then extras.** A missing requirement costs more than any polish gains.
6. **Smallest diff that works.** No rewrites of working code. In the last 60 minutes: bug fixes and polish only.
7. **One owner per file at a time.** Check `HANDOFF.md → In progress` before editing; claim the files you touch.
8. **No placeholder content.** No lorem ipsum, TODO text, default framework logos/titles, `alert()`, or console errors/warnings.
9. **Every screen has every state:** loading, empty, error, success, and a disabled state for buttons while busy.
10. **A stranger must succeed without us.** In-app onboarding/instructions. README: what it is + how to run in 3 lines.
11. **Files are UTF-8.** Never create files with PowerShell `>` / `echo >` (that writes UTF-16 and breaks tests). Use the editor/agent file tools.
12. **Never commit secrets** (passwords, tokens, `.env`). **Never add Co-Authored-By or AI attribution lines to commits.**
13. **Do not rename or move files/functions the hidden tests might import** (anything in the starter repo). Add, don't restructure.

## Handoff protocol
- Task for Claude → add under `## Queue for Claude` in `HANDOFF.md`, then run `scripts/ask-claude.ps1 -FromHandoff` (or `scripts/ask-claude.ps1 "task"`).
- Task for Antigravity → add under `## Queue for Antigravity`, then run `scripts/ask-antigravity.ps1 -FromHandoff`.
- When finished: move the item to `## Done` as `- [agent] what changed — how verified`.
- When your queue is empty, write `ANTIGRAVITY_IDLE` or `CLAUDE_IDLE` on the `Status:` line of `HANDOFF.md`.

## Definition of done (per feature)
- Works end to end from a fresh clone (`npm ci && npm start` / open `index.html`).
- Mission 3: has juice (feedback, sound, animation) on every player action.
- Mission 5: has loading / empty / error / success states and works on a narrow (mobile) window.
- Committed and pushed; hidden-test count checked on the mission page and noted in `PLAN.md`.
