# SCORING.md: What the judges score (spend time in this order)

## Mission 3: Game (40 pts)
| Criterion | Pts | What earns it |
|---|---|---|
| **Fun and game feel** | **12** | Tight controls, instant feedback, screen shake, hit-stop, particles, easing, a difficulty curve, "one more try" loop, score + best score. |
| **Meets the six requirements** | **9** | Every one of the six in `MISSION.md` visibly works. Check them off in `PLAN.md`. Partial = lost points. |
| Art and sound cohesion | 7 | One palette (3–5 colors), one font, one art style. SFX on every action + music loop, with a mute toggle. Generated Web Audio is fine. |
| Completeness and polish | 7 | Title screen → play → game over → restart. Pause. No dead ends, no console errors, no placeholder art. |
| Idea and creativity | 5 | One twist on a known genre, explainable in one sentence. |

Priority: requirements (9) → core loop feels good (12) → start/end screens (7) → sound+palette (7) → twist (5).

## Mission 5: Product (60 pts)
| Criterion | Pts | What earns it |
|---|---|---|
| **Works end to end** | **16** | The core user journey completes with real data, no crashes, data persists across reloads. Hidden tests pass. |
| **Product quality: design, UX, states** | **14** | Consistent spacing/type scale, loading/empty/error/success states, keyboard + mobile friendly, clear feedback on every action. |
| Ambition and craft | 12 | One "wow" feature beyond the brief that works perfectly. Clean code, no hacks visible to users. |
| Idea and purpose | 9 | Clear who-it's-for and why, stated on the first screen. |
| Ready for a stranger | 9 | Zero-instruction first run: onboarding, sample data / demo button, helpful empty states, README run steps. |

Priority: end-to-end (16) → states/UX (14) → stranger-ready (9) → purpose copy (9) → one wow feature (12).

## Judge checklist (run before every push in the last 2 hours)
- [ ] Fresh clone → install → run works with Node 20
- [ ] Zero console errors / warnings
- [ ] Every requirement in `MISSION.md` demonstrably works
- [ ] A stranger understands what to do in 5 seconds
- [ ] No placeholder text, default titles, or default favicons
- [ ] Narrow window (375px) still usable
- [ ] Hidden-test count on the mission page did not go down
