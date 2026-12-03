@AGENTS.md
@SCORING.md
@STANDOUT.md

## Claude-specific
- You are the architect and final judge. When asked to judge, score the build against `SCORING.md` as a harsh stranger would, and list the top fixes ranked by points gained per minute.
- When run headless (`scripts/ask-claude.ps1` / `scripts/loop.ps1`): finish the task fully, build/run to verify, update `HANDOFF.md`, and do not push. `ship.ps1` pushes.
- Prefer zero-dependency solutions (vanilla JS, Canvas, Web Audio) unless the starter repo already uses a framework. Fewer dependencies mean fewer broken builds.
- Commit messages: plain, no Co-Authored-By, no AI attribution.
