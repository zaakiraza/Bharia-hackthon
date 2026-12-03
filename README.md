# Hackathon kit: Claude Code ⇄ Antigravity

```
hackathon/
├─ install-kit.ps1      copy the kit into a mission repo
├─ kit/                 the files that get copied
│  ├─ AGENTS.md         rule book (both agents)
│  ├─ CLAUDE.md         Claude's entry point (imports AGENTS/SCORING/STANDOUT)
│  ├─ SCORING.md        judge rubric + priorities
│  ├─ STANDOUT.md       how to not look like every other Claude entry
│  ├─ MISSION.md        paste the mission text here
│  ├─ PLAN.md           plan, requirement checklist, hidden-test log
│  ├─ HANDOFF.md        the task queue between the two agents
│  ├─ .agent/           Antigravity rules + workflows (handoff, polish)
│  └─ scripts/
│     ├─ ask-claude.ps1        anyone → Claude (headless)
│     ├─ ask-antigravity.ps1   anyone → Antigravity agent
│     ├─ judge.ps1             Claude scores the build, queues fixes
│     ├─ ship.ps1              checks → commit → push (no AI attribution)
│     ├─ loop.ps1              judge → Claude → Antigravity → ship, N rounds
│     └─ open-in-antigravity.ps1
└─ fd_workers-setup/    the setup repo (thrown away at round start)
```

## When the round starts (5 minutes)
1. `nodeuse` / `node -v` should print **v20.x**.
2. Clone the mission repo into this folder, then install the kit:
   ```powershell
   .\install-kit.ps1 .\<mission-repo>
   ```
3. Paste the mission page into `<mission-repo>\MISSION.md`.
4. Open it in Antigravity: `.\<mission-repo>\scripts\open-in-antigravity.ps1`
5. In Claude Code (desktop app or `claude` in the repo): *"Read MISSION.md, fill PLAN.md, scaffold a running skeleton, ship it."*

## Talking between agents
| From → To | How |
|---|---|
| Antigravity → Claude | Its rules tell it to run `scripts/ask-claude.ps1 -FromHandoff` |
| Claude → Antigravity | `scripts/ask-antigravity.ps1 "task"` (opens the task in Antigravity's agent chat) |
| You → both, automatically | `scripts/loop.ps1 -Rounds 3` |

## The loop
`judge.ps1` (Claude scores vs SCORING.md → `JUDGE.md`, queues fixes) → `ask-claude.ps1` (logic fixes) → `ask-antigravity.ps1 -Wait` (UI/feel fixes) → `ship.ps1` (build + tests must pass → push → hidden tests run) → repeat.

Use `-NoAntigravity` for a fully unattended Claude-only loop, `-Yolo` to let Claude run any command (throwaway repos only), `-NoPush` to keep it local.

## Team of 3: suggested split
- **Zakir:** runs the loop, owns `MISSION.md`/`PLAN.md`, watches the hidden-test count.
- **Adeeb:** in Antigravity: UI, art, sound, browser checks.
- **Khalil:** plays/uses the build as a stranger every 20 min, files issues into `HANDOFF.md`, writes the README + demo path.
