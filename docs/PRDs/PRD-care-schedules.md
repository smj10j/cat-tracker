# PRD: Care Schedules v2 — Calendar-Monthly, Tapers, Persistent Reminders

| | |
|---|---|
| **Status** | `Implemented` (approved by owner request, 2026-12-26) |
| **Created** | 2026-12-26 |
| **Related** | PRD-medication-reminders.md, PRD-actionable-notifications.md, PRD-care-extensions.md, PRD-aura-api.md |

## Problems (owner-reported)

1. **No "1st of the month".** Monthly items run on a 30-day interval, so the day of the month drifts (Revolution).
2. **Number entry washes out on iPad.** Text in entry fields and date wheels can be unreadable against the background.
3. **Reminders bunch up.** Lyla's weekly weigh-in was due at both 9 AM and 10 AM on the same day.
4. **A missed reminder never repeats.** One push at the due hour, one follow-up 24 h later, then silence.
5. **No tapering schedules.** "0.5 ml every 12 h for 4 days, then 0.5 ml every 24 h for 4 days" cannot be entered.
6. **The care-item form has grown by accretion.** It should be easy for a new user and still cover the above.

## Root cause of #3

`PUT /api/auth/me` regenerated doses only the *first* time a timezone was set. On 2026-12-10 the owner's device
reported a different timezone (Mountain) for about two days. `users.timezone` changed, the hourly cron then
generated the next 90 days of doses at 9 AM in the new zone, and when the timezone changed back the doses
generated at the old offset stayed. `UNIQUE(medication_id, due_at)` didn't catch it because the two sets are an
hour apart. Every scheduled item owned by that user gained duplicates; the weekly one showed it first.

## What ships

### A. Calendar-monthly (`day_of_month`)
- `medications.day_of_month` (1–31). With `frequency = 'monthly'`, doses fall on that day each month; in a
  shorter month, on its last day (31 → Feb 28/29, Apr 30).
- `monthly` with `day_of_month` NULL keeps the legacy 30-day interval, so items saved by older app builds don't move.
  The new forms always send a day, defaulting to the start date's day; an existing monthly item opened and
  saved in the new form becomes calendar-monthly.
- Calendar-monthly is always "stick to schedule" (`schedule_mode = 'fixed'`).
- Presets that are labelled monthly products (Revolution, Revolution Plus, Advantage Multi, Frontline Plus) become
  `monthly` instead of "every 30 days".

### B. Tapers (`frequency = 'taper'`, `schedule_steps`)
- `medications.schedule_steps`: JSON array of 1–8 steps `{ dose, every_hours, days }`. `every_hours` is one of
  6, 8, 12, 24, 48, 72, 168; `days` is 1–365; the whole course is at most 365 days.
- Steps run back to back from `start_date` + `reminder_time` (the first dose). Each step has
  `ceil(days × 24 / every_hours)` doses, `every_hours` apart in local wall-clock time. The course ends after the
  last step; `end_date` is set to the last dose's date by the server.
- `medication_doses.dose` carries each dose's amount. Inbox, pushes, the sitter view and Aura's day show
  `COALESCE(dose row, care item)`, so older app builds show the right amount without an update.
- A taper is always `fixed`. No clinical content: the app stores what the vet prescribed and suggests no protocol.

### C. Persistent reminders (`important`, `repeat_hours`)
- `medications.important` (0/1, default 0) and `medications.repeat_hours` (1–24, default 6), both in the form.
- For an important item, an unresolved dose is pushed again every `repeat_hours` after its last push until it is
  given, skipped, expired to `missed`, or superseded by a later due dose of the same item. A snooze pauses the
  repeats; they resume from the re-ping when the snooze ends.
- Quiet hours defer a repeat (never drop it). Muted items get none. The single 24 h follow-up is not sent for
  important items — the repeats replace it.
- `medication_doses.last_reminder_at` records the last repeat.

### D. Duplicate-dose fix
- One reconcile routine (`syncFutureDoses`) is used by the cron, by every timezone change, by item edits and by
  interval re-anchoring: pending future doses that are not on the item's current schedule are removed, missing
  ones inserted. Resolved, snoozed and past doses are never touched.
- One-off cleanup of the duplicate pending doses in production.

### E. Form (web + iOS, same structure)
1. **Preset** (unchanged).
2. **What** — name, type, notes.
3. **Schedule** — one "How often" choice: Daily · Twice daily · Weekly · Monthly · Every N days · Tapering ·
   As needed. Only the fields that choice needs appear (day of month; interval; the step list). Dose amount sits
   here; for a taper each step has its own. A one-line plain-language summary of the schedule is shown under it.
4. **Reminders** — Important toggle and "remind again every N hours"; per-user mute (edit only).
5. **More options** (collapsed unless in use) — after-a-dose behaviour, stop date, stock tracking.
- "Course length (total doses)" is removed from the forms: it was stored but never affected the schedule. The
  column and API field stay.

### F. iPad contrast
- Date wheels followed a hard-coded dark variant; they now follow the active theme mode. Numeric and text entry
  fields use an opaque field background with the ink colour and a matching keyboard appearance.

## API (additive)

`MedicationInput` / `Medication`: `day_of_month`, `schedule_steps`, `important`, `repeat_hours`.
`VALID_FREQUENCIES` gains `taper`. `MedicationDose.dose`. `Medication.next_dose` (amount of the next pending dose).
Aura: `amount` is per dose. No endpoint added or removed.

## Not in it

Per-weekday schedules, multiple reminder times per day beyond the taper step intervals, household-wide push
fan-out (reminders still go to the item's creator), Aura snooze/skip.
