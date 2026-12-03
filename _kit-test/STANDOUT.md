# STANDOUT.md: Beating other teams that also use Claude

Everyone has the same model. Default Claude output looks the same everywhere: purple gradients, Inter font, rounded cards, emoji headings, "✨ Welcome to AppName". Judges see 20 of those. Difference comes from taste, finish, and reliability.

## 1. Kill the default look (both missions)
- **No** purple/indigo gradient, no glassmorphism, no emoji in headings, no generic hero text.
- Pick a **specific visual reference** in `PLAN.md` before styling (e.g. "1980s arcade cabinet", "Swiss railway signage", "field notebook") and commit to it everywhere: palette, font, borders, motion, sound.
- One distinctive font pairing (display + body). Max 5 colors. One consistent radius and spacing scale (4/8/16/24/32).
- Custom favicon and page `<title>`.

## 2. Reliability beats features
- Most teams lose "works end to end" points to a crash in the last hour. We don't add features after the 75% mark.
- Every push passes the judge checklist in `SCORING.md`.
- Persist state (localStorage) so a refresh never loses work.

## 3. Juice (Mission 3: 12 points live here)
- Every input has a response within 1 frame: sound + visual.
- Screen shake (small), hit-stop (40–80 ms), particles, squash/stretch, eased tweens. Never linear.
- Score pops, combo counter, best score saved, instant restart (R / Space).
- Difficulty ramps over 60–90 s. The first 10 seconds teach the controls without text.
- Generated sound via Web Audio (no asset loading failures). Mute toggle (M).

## 4. Product craft (Mission 5)
- First screen states **who it's for and what it does** in one sentence.
- "Try with sample data" button so judges never face an empty app.
- Skeleton loaders, friendly empty states with a next action, inline errors with retry.
- Keyboard shortcuts for power users, focus rings, `aria-label`s.
- Optimistic UI + toasts for every action. Undo for destructive actions.
- One wow feature, finished perfectly, beats three half-done ones.

## 5. Presentation
- README: one-line pitch, a screenshot/GIF, 3-line run steps, feature list mapped to the requirements.
- The demo path is rehearsed: a 60-second "happy path" written in `PLAN.md`.
