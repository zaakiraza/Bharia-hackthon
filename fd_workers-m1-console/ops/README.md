# Production evidence

- `tickets/` holds the open tickets from users, with only what they know. They are incomplete on purpose.
- `incident-logs/app.log` is a slice of last week's production log. `metrics.csv` is the daily numbers.

They show what the platform did, not why. Use them with the handbook to find root causes before you patch symptoms.
Not every ticket is a defect: some describe the platform working as its handbook says.

Also required: fill in `POSTMORTEM.md` (what caused the problems, what you changed, how to stop it happening again).
