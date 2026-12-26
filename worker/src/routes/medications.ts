import { Hono } from 'hono'
import type { AppEnv } from '../types'
import { getCatRole, hasRole } from '../lib/household'
import { localToUTC } from '../../../shared/lib/dates'
import { VALID_FREQUENCIES, isAsNeeded } from '../../../shared/lib/constants'
import {
  scheduleOccurrences, parseSteps, validateSteps, isTaper, supportsIntervalMode, taperEndDate,
  frequencyToDays, addDays, REPEAT_HOURS_DEFAULT, REPEAT_HOURS_MIN, REPEAT_HOURS_MAX,
} from '../../../shared/lib/schedule'

const medications = new Hono<AppEnv>()

// ---------------------------------------------------------------------------
// Dose generation helpers
//
// WHEN doses fall is decided by the shared schedule engine (shared/lib/schedule.ts);
// this file turns those local wall-clock occurrences into UTC `due_at` rows and
// keeps the stored future doses in step with the schedule (syncFutureDoses).
// ---------------------------------------------------------------------------

export { frequencyToDays, addDays }

interface DoseRow {
  medication_id: string
  due_at: string // 'YYYY-MM-DD HH:MM:00' — SQLite datetime format for correct comparisons
  dose_amount?: string | null // this dose's own amount (taper steps)
}

type DB = AppEnv['Bindings']['DB']

/** The columns of a care item that decide its schedule. */
export interface ScheduleMed {
  id: string
  start_date: string
  reminder_time: string
  frequency: string
  frequency_days: number | null
  end_date: string | null
  schedule_mode?: string | null
  day_of_month?: number | null
  schedule_steps?: string | null
}

/** SELECT list for a ScheduleMed, for a medications row aliased `m`. */
export const SCHEDULE_COLUMNS =
  'm.id, m.start_date, m.reminder_time, m.frequency, m.frequency_days, m.end_date, m.schedule_mode, m.day_of_month, m.schedule_steps'

// Generate doses for a medication within [start_date, min(end_date, windowEnd)].
// When timezone is provided, due_at values are converted to UTC.
// When null (unmigrated users), due_at remains as naive local time (legacy behavior).
// When windowStart is provided, occurrences on dates before it are not created —
// a backdated start_date acts as a schedule anchor, not an overdue backlog.
export function generateDosesFor(
  med: ScheduleMed,
  windowEnd: string,              // YYYY-MM-DD
  timezone: string | null = null,
  windowStart: string | null = null, // YYYY-MM-DD
): DoseRow[] {
  const occurrences = scheduleOccurrences({
    frequency: med.frequency,
    frequency_days: med.frequency_days,
    day_of_month: med.day_of_month ?? null,
    steps: isTaper(med.frequency) ? parseSteps(med.schedule_steps) : null,
    reminder_time: med.reminder_time,
    start_date: med.start_date,
    end_date: med.end_date,
  }, windowEnd, windowStart)
  return occurrences.map(o => ({
    medication_id: med.id,
    due_at: timezone ? localToUTC(o.date, o.time, timezone) : `${o.date} ${o.time}:00`,
    ...(o.dose !== null ? { dose_amount: o.dose } : {}),
  }))
}

// Positional form, kept for callers that have no day-of-month or steps.
export function generateDoses(
  medicationId: string,
  startDate: string,    // YYYY-MM-DD
  reminderTime: string, // HH:MM (user's local time)
  frequency: string,
  frequencyDays: number | null,
  endDate: string | null,
  windowEnd: string,    // YYYY-MM-DD
  timezone: string | null = null,
  windowStart: string | null = null, // YYYY-MM-DD
): DoseRow[] {
  return generateDosesFor({
    id: medicationId, start_date: startDate, reminder_time: reminderTime,
    frequency, frequency_days: frequencyDays, end_date: endDate,
  }, windowEnd, timezone, windowStart)
}

// Idempotent batch insert — chunks of 100 to stay within D1 batch limits
export async function insertDoses(db: DB, doses: DoseRow[]): Promise<void> {
  if (doses.length === 0) return
  const CHUNK = 100
  const stmt = db.prepare('INSERT OR IGNORE INTO medication_doses (medication_id, due_at, dose_amount) VALUES (?, ?, ?)')
  for (let i = 0; i < doses.length; i += CHUNK) {
    const chunk = doses.slice(i, i + CHUNK)
    await db.batch(chunk.map(d => stmt.bind(d.medication_id, d.due_at, d.dose_amount ?? null)))
  }
}

// 90 days from today as YYYY-MM-DD. Intentionally UTC-based: it only bounds
// how far ahead doses are pre-generated, so a ±1-day skew is harmless.
export function windowEnd90(): string {
  return new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10)
}

// Today (YYYY-MM-DD) in the user's timezone; falls back to UTC when unset.
export function userLocalToday(timezone: string | null): string {
  const now = new Date()
  if (!timezone) return now.toISOString().slice(0, 10)
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now)
}

// Current wall-clock time (HH:MM, 24h) in the user's timezone; UTC when unset.
// Used by the digest/quiet-hours cron logic (PRD-actionable-notifications).
export function userLocalHM(timezone: string | null): string {
  const now = new Date()
  if (!timezone) return now.toISOString().slice(11, 16)
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now)
  const get = (t: string) => parts.find(p => p.type === t)?.value ?? '00'
  return `${get('hour').padStart(2, '0')}:${get('minute').padStart(2, '0')}`
}

// Earliest occurrence date worth generating: one interval before the user's
// local today, so at most the single most recent (possibly still-due)
// occurrence is created for a backdated start_date. A taper entered after it
// began starts from today: its earlier doses are history the owner didn't log here.
export function generationWindowStart(
  frequency: string,
  frequencyDays: number | null,
  timezone: string | null,
): string {
  if (isTaper(frequency)) return userLocalToday(timezone)
  return addDays(userLocalToday(timezone), -frequencyToDays(frequency, frequencyDays))
}

// Local calendar date of a UTC datetime string, in the given timezone.
function localDateOf(utcDatetime: string, timezone: string | null): string {
  if (!timezone) return utcDatetime.slice(0, 10)
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(utcDatetime.replace(' ', 'T') + 'Z'))
}

/** Whether this item re-anchors to the last given dose ('interval' mode, where it can apply). */
export function reanchors(med: Pick<ScheduleMed, 'schedule_mode' | 'frequency' | 'day_of_month'>): boolean {
  return med.schedule_mode === 'interval' && supportsIntervalMode(med.frequency, med.day_of_month)
}

// The date future doses should be generated from. For 'interval' medications
// the schedule re-anchors to (last given dose + interval); 'fixed' medications
// stay on the start_date grid. Cron and PUT regeneration MUST use this — using
// start_date directly would resurrect grid doses the re-anchor path deleted.
export async function effectiveAnchorStart(
  db: DB,
  med: { id: string; start_date: string; schedule_mode?: string | null; frequency: string; frequency_days: number | null; day_of_month?: number | null },
  timezone: string | null,
): Promise<string> {
  if (!reanchors(med)) return med.start_date
  const last = await db.prepare(
    `SELECT administered_at FROM medication_doses
     WHERE medication_id = ? AND administered_at IS NOT NULL
     ORDER BY administered_at DESC LIMIT 1`
  ).bind(med.id).first<{ administered_at: string }>()
  if (!last) return med.start_date
  return addDays(localDateOf(last.administered_at, timezone), frequencyToDays(med.frequency, med.frequency_days))
}

const nowSql = () => new Date().toISOString().replace('T', ' ').slice(0, 19)

/**
 * Bring a care item's stored doses from `fromUTC` onward in step with its
 * current schedule: pending doses that are no longer on the schedule are
 * removed, missing ones inserted, and a pending dose's amount corrected.
 *
 * This is the ONE place future doses are reconciled — the hourly cron, a
 * timezone change, an edit and interval re-anchoring all call it. Inserting
 * alone (as the cron used to) leaves the old doses behind whenever the schedule
 * moves, e.g. after a timezone change: two reminders an hour apart
 * (PRD-care-schedules § Root cause of #3).
 *
 * Never touched: doses that were given or skipped, doses that are snoozed, and
 * anything before `fromUTC`.
 *
 * @param inclusive  true: reconcile doses with due_at >= fromUTC; false: > fromUTC
 */
export async function syncFutureDoses(
  db: DB,
  med: ScheduleMed,
  timezone: string | null,
  fromUTC: string = nowSql(),
  inclusive = false,
): Promise<void> {
  const cmp = inclusive ? '>=' : '>'
  const keep = (dueAt: string) => (inclusive ? dueAt >= fromUTC : dueAt > fromUTC)

  const anchor = await effectiveAnchorStart(db, med, timezone)
  const desired = generateDosesFor(
    { ...med, start_date: anchor }, windowEnd90(), timezone,
    generationWindowStart(med.frequency, med.frequency_days, timezone),
  ).filter(d => keep(d.due_at))
  const want = new Map(desired.map(d => [d.due_at, d.dose_amount ?? null]))

  const existing = await db.prepare(
    `SELECT id, due_at, dose_amount, administered_at, skipped, snoozed_until
     FROM medication_doses WHERE medication_id = ? AND due_at ${cmp} ?`
  ).bind(med.id, fromUTC).all<{
    id: string; due_at: string; dose_amount: string | null
    administered_at: string | null; skipped: number; snoozed_until: string | null
  }>()
  const have = new Set(existing.results.map(r => r.due_at))
  const untouched = existing.results.filter(r => r.administered_at === null && r.skipped === 0 && r.snoozed_until === null)

  const stale = untouched.filter(r => !want.has(r.due_at)).map(r => r.id)
  for (let i = 0; i < stale.length; i += 50) {
    const chunk = stale.slice(i, i + 50)
    await db.prepare(
      `DELETE FROM medication_doses WHERE id IN (${chunk.map(() => '?').join(',')})
         AND administered_at IS NULL AND skipped = 0`
    ).bind(...chunk).run()
  }

  const amended = untouched.filter(r => want.has(r.due_at) && (want.get(r.due_at) ?? null) !== r.dose_amount)
  if (amended.length > 0) {
    const stmt = db.prepare('UPDATE medication_doses SET dose_amount = ? WHERE id = ?')
    for (let i = 0; i < amended.length; i += 100) {
      await db.batch(amended.slice(i, i + 100).map(r => stmt.bind(want.get(r.due_at) ?? null, r.id)))
    }
  }

  await insertDoses(db, desired.filter(d => !have.has(d.due_at)))
}

// ---------------------------------------------------------------------------
// Request validation for the schedule fields added by PRD-care-schedules
// ---------------------------------------------------------------------------

interface ScheduleExtras {
  day_of_month?: unknown
  schedule_steps?: unknown
  important?: unknown
  repeat_hours?: unknown
}

function parseDayOfMonth(v: unknown): number | null | 'invalid' {
  if (v === null || v === undefined) return null
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 31 ? v : 'invalid'
}

function parseRepeatHours(v: unknown): number | 'invalid' {
  if (v === null || v === undefined) return REPEAT_HOURS_DEFAULT
  return typeof v === 'number' && Number.isInteger(v) && v >= REPEAT_HOURS_MIN && v <= REPEAT_HOURS_MAX ? v : 'invalid'
}

const truthy = (v: unknown) => v === true || v === 1

// ---------------------------------------------------------------------------
// Medication CRUD
// ---------------------------------------------------------------------------

// GET /api/medications[?cat_id=]
medications.get('/medications', async (c) => {
  const userId = c.get('userId')
  const catId = c.req.query('cat_id')
  const nowUTC = new Date().toISOString().replace('T', ' ').slice(0, 19)

  // next_due_at is the earliest UNRESOLVED dose — including one already
  // overdue. An overdue dose IS the next dose to give; skipping past it made
  // rows read "due July 30 · overdue" while June 30 sat unresolved.

  const householdFilter = `(
      c.household_id IN (
        SELECT household_id FROM household_members WHERE user_id = ? AND status = 'active'
      ) OR (c.user_id = ? AND c.household_id IS NULL)
    )`

  const rows = catId
    ? await c.env.DB.prepare(
        `SELECT m.*,
           (SELECT due_at FROM medication_doses d
            WHERE d.medication_id = m.id AND d.administered_at IS NULL AND d.skipped = 0 AND d.missed = 0
            ORDER BY d.due_at ASC LIMIT 1) AS next_due_at,
           (SELECT dose_amount FROM medication_doses d
            WHERE d.medication_id = m.id AND d.administered_at IS NULL AND d.skipped = 0 AND d.missed = 0
            ORDER BY d.due_at ASC LIMIT 1) AS next_dose,
           (SELECT COUNT(*) FROM medication_doses d
            WHERE d.medication_id = m.id AND d.administered_at IS NULL AND d.skipped = 0 AND d.missed = 0
              AND d.due_at < ?) AS overdue_count,
           (SELECT MAX(administered_at) FROM medication_doses d
            WHERE d.medication_id = m.id AND d.administered_at IS NOT NULL) AS last_given_at,
           EXISTS (SELECT 1 FROM care_item_mutes cm WHERE cm.user_id = ? AND cm.medication_id = m.id) AS muted
         FROM medications m
         JOIN cats c ON c.id = m.cat_id
         WHERE ${householdFilter} AND m.cat_id = ? AND m.is_active = 1
         ORDER BY m.name ASC`
      ).bind(nowUTC, userId, userId, userId, catId).all()
    : await c.env.DB.prepare(
        `SELECT m.*,
           (SELECT due_at FROM medication_doses d
            WHERE d.medication_id = m.id AND d.administered_at IS NULL AND d.skipped = 0 AND d.missed = 0
            ORDER BY d.due_at ASC LIMIT 1) AS next_due_at,
           (SELECT dose_amount FROM medication_doses d
            WHERE d.medication_id = m.id AND d.administered_at IS NULL AND d.skipped = 0 AND d.missed = 0
            ORDER BY d.due_at ASC LIMIT 1) AS next_dose,
           (SELECT COUNT(*) FROM medication_doses d
            WHERE d.medication_id = m.id AND d.administered_at IS NULL AND d.skipped = 0 AND d.missed = 0
              AND d.due_at < ?) AS overdue_count,
           (SELECT MAX(administered_at) FROM medication_doses d
            WHERE d.medication_id = m.id AND d.administered_at IS NOT NULL) AS last_given_at,
           EXISTS (SELECT 1 FROM care_item_mutes cm WHERE cm.user_id = ? AND cm.medication_id = m.id) AS muted
         FROM medications m
         JOIN cats c ON c.id = m.cat_id
         WHERE ${householdFilter} AND m.is_active = 1
         ORDER BY m.name ASC`
      ).bind(nowUTC, userId, userId, userId).all()

  return c.json(rows.results)
})

// POST /api/medications
medications.post('/medications', async (c) => {
  const userId = c.get('userId')
  const body = await c.req.json<{
    cat_id: string
    name: string
    type?: string
    dose?: string | null
    frequency: string
    frequency_days?: number | null
    reminder_time?: string
    start_date: string
    end_date?: string | null
    doses_total?: number | null
    notes?: string | null
    doses_remaining?: number | null
    refill_alert_threshold?: number | null
    schedule_mode?: string
    first_dose_given?: boolean
  } & ScheduleExtras>()

  if (!body.cat_id || !body.name?.trim() || !body.frequency || !body.start_date) {
    return c.json({ error: 'cat_id, name, frequency, and start_date are required' }, 400)
  }
  const VALID_FREQS = new Set<string>(VALID_FREQUENCIES)
  if (!VALID_FREQS.has(body.frequency)) {
    return c.json({ error: 'Invalid frequency' }, 400)
  }
  if (body.frequency === 'custom' && !body.frequency_days) {
    return c.json({ error: 'frequency_days required for custom frequency' }, 400)
  }
  // PRN items must not carry refill alerts — owners administer unpredictably.
  const asNeeded = isAsNeeded(body.frequency)
  const taper = isTaper(body.frequency)

  // Calendar-monthly: the day of the month doses fall on (PRD-care-schedules A).
  const dayOfMonth = body.frequency === 'monthly' ? parseDayOfMonth(body.day_of_month) : null
  if (dayOfMonth === 'invalid') return c.json({ error: 'day_of_month must be a whole number 1–31' }, 400)

  // Taper: the steps are the schedule (PRD-care-schedules B).
  const steps = taper ? parseSteps(body.schedule_steps) : null
  if (taper && !steps) {
    return c.json({ error: validateSteps(body.schedule_steps) ?? 'schedule_steps is invalid' }, 400)
  }

  const repeatHours = parseRepeatHours(body.repeat_hours)
  if (repeatHours === 'invalid') {
    return c.json({ error: `repeat_hours must be a whole number ${REPEAT_HOURS_MIN}–${REPEAT_HOURS_MAX}` }, 400)
  }

  const requestedMode = body.schedule_mode ?? (body.frequency === 'custom' ? 'interval' : 'fixed')
  if (requestedMode !== 'fixed' && requestedMode !== 'interval') {
    return c.json({ error: 'Invalid schedule_mode' }, 400)
  }
  // Calendar-monthly, tapers, twice-daily and as-needed are pinned; only the rest can re-anchor.
  const scheduleMode = supportsIntervalMode(body.frequency, dayOfMonth) ? requestedMode : 'fixed'

  // Verify cat access (supports household sharing)
  const catRole = await getCatRole(c.env.DB, body.cat_id, userId)
  if (!catRole) return c.json({ error: 'Cat not found' }, 404)
  if (!hasRole(catRole, 'editor')) return c.json({ error: 'Editor access required' }, 403)

  const reminderTime = body.reminder_time ?? '09:00'
  const id = crypto.randomUUID().replace(/-/g, '').slice(0, 16)
  const endDate = asNeeded ? null
    : steps ? taperEndDate(body.start_date, reminderTime, steps)
    : (body.end_date ?? null)

  await c.env.DB.prepare(
    `INSERT INTO medications
       (id, cat_id, user_id, name, type, dose, frequency, frequency_days,
        reminder_time, start_date, end_date, doses_total, notes,
        doses_remaining, refill_alert_threshold, schedule_mode,
        day_of_month, schedule_steps, important, repeat_hours)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    id, body.cat_id, userId,
    body.name.trim().slice(0, 200),
    (body.type ?? 'other').slice(0, 50),
    taper ? null : (body.dose?.trim().slice(0, 100) ?? null),
    body.frequency,
    asNeeded || taper ? null : (body.frequency_days ?? null),
    reminderTime,
    body.start_date,
    endDate,
    asNeeded ? null : (body.doses_total ?? null),
    body.notes?.trim().slice(0, 1000) ?? null,
    asNeeded ? null : (body.doses_remaining ?? null),
    asNeeded ? null : (body.refill_alert_threshold ?? null),
    scheduleMode,
    dayOfMonth,
    steps ? JSON.stringify(steps) : null,
    !asNeeded && truthy(body.important) ? 1 : 0,
    repeatHours,
  ).run()

  // Look up user timezone for UTC dose generation
  const userRow = await c.env.DB.prepare('SELECT timezone FROM users WHERE id = ?').bind(userId).first<{ timezone: string | null }>()
  const tz = userRow?.timezone ?? null

  // Generate 90 days of doses, windowed so a backdated start_date anchors the
  // schedule instead of creating an instantly-overdue backlog.
  const doses = generateDosesFor({
    id, start_date: body.start_date, reminder_time: reminderTime, frequency: body.frequency,
    frequency_days: body.frequency_days ?? null, end_date: endDate,
    day_of_month: dayOfMonth, schedule_steps: steps ? JSON.stringify(steps) : null,
  }, windowEnd90(), tz, generationWindowStart(body.frequency, body.frequency_days ?? null, tz))
  await insertDoses(c.env.DB, doses)

  // "Already gave the first dose" — mark the single past occurrence given so it
  // lands in history instead of the overdue inbox.
  if (body.first_dose_given && !asNeeded && !taper) {
    const nowUTC = new Date().toISOString().replace('T', ' ').slice(0, 19)
    await c.env.DB.prepare(
      `UPDATE medication_doses SET administered_at = due_at
       WHERE id = (SELECT id FROM medication_doses
                   WHERE medication_id = ? AND due_at < ? AND administered_at IS NULL AND skipped = 0
                   ORDER BY due_at DESC LIMIT 1)`
    ).bind(id, nowUTC).run()
  }

  const med = await c.env.DB.prepare('SELECT * FROM medications WHERE id = ?').bind(id).first()
  return c.json(med, 201)
})

// GET /api/medications/:id
medications.get('/medications/:id', async (c) => {
  const userId = c.get('userId')
  const id = c.req.param('id')

  const med = await c.env.DB.prepare(
    `SELECT m.*,
       EXISTS (SELECT 1 FROM care_item_mutes cm WHERE cm.user_id = ? AND cm.medication_id = m.id) AS muted
     FROM medications m WHERE m.id = ?`
  ).bind(userId, id).first<{ cat_id: string }>()
  if (!med) return c.json({ error: 'Not found' }, 404)
  const medRole = await getCatRole(c.env.DB, med.cat_id, userId)
  if (!medRole) return c.json({ error: 'Not found' }, 404)

  // Last 30 + next 30 doses
  const doses = await c.env.DB.prepare(
    `SELECT * FROM medication_doses WHERE medication_id = ?
     ORDER BY due_at DESC LIMIT 60`
  ).bind(id).all()

  return c.json({ ...med, doses: doses.results })
})

// PUT /api/medications/:id
medications.put('/medications/:id', async (c) => {
  const userId = c.get('userId')
  const id = c.req.param('id')

  type MedRow = {
    cat_id: string; name: string; type: string; dose: string | null; frequency: string
    frequency_days: number | null; reminder_time: string; start_date: string
    end_date: string | null; doses_total: number | null; notes: string | null
    is_active: number; doses_remaining: number | null; refill_alert_threshold: number | null
    schedule_mode: string
    day_of_month: number | null; schedule_steps: string | null; important: number; repeat_hours: number
  }
  const med = await c.env.DB.prepare('SELECT * FROM medications WHERE id = ?').bind(id).first<MedRow>()
  if (!med) return c.json({ error: 'Not found' }, 404)
  const putRole = await getCatRole(c.env.DB, med.cat_id, userId)
  if (!putRole) return c.json({ error: 'Not found' }, 404)
  if (!hasRole(putRole, 'editor')) return c.json({ error: 'Editor access required' }, 403)

  // Fields absent from the body keep their stored value, so an older app build
  // that doesn't know day_of_month / schedule_steps / important can't erase them.
  const body = await c.req.json<Partial<Omit<MedRow, 'day_of_month' | 'schedule_steps' | 'important' | 'repeat_hours'>> & ScheduleExtras>()

  const name = (body.name?.trim() ?? med.name).slice(0, 200)
  const type = (body.type ?? med.type).slice(0, 50)
  const frequency = body.frequency ?? med.frequency
  if (!new Set<string>(VALID_FREQUENCIES).has(frequency)) return c.json({ error: 'Invalid frequency' }, 400)
  const asNeeded = isAsNeeded(frequency)
  const taper = isTaper(frequency)
  const frequencyDays = taper ? null : ('frequency_days' in body ? (body.frequency_days ?? null) : med.frequency_days)
  const reminderTime = body.reminder_time ?? med.reminder_time
  const startDate = body.start_date ?? med.start_date
  const dosesTotal = 'doses_total' in body ? (body.doses_total ?? null) : med.doses_total
  const notes = 'notes' in body ? (body.notes?.trim().slice(0, 1000) ?? null) : med.notes
  const isActive = 'is_active' in body ? (body.is_active ?? 1) : med.is_active
  const dosesRemaining = 'doses_remaining' in body ? (body.doses_remaining ?? null) : med.doses_remaining
  const refillThreshold = 'refill_alert_threshold' in body ? (body.refill_alert_threshold ?? null) : med.refill_alert_threshold

  const dayOfMonth = frequency !== 'monthly' ? null
    : ('day_of_month' in body ? parseDayOfMonth(body.day_of_month) : med.day_of_month)
  if (dayOfMonth === 'invalid') return c.json({ error: 'day_of_month must be a whole number 1–31' }, 400)

  const steps = !taper ? null
    : ('schedule_steps' in body ? parseSteps(body.schedule_steps) : parseSteps(med.schedule_steps))
  if (taper && !steps) {
    return c.json({ error: validateSteps('schedule_steps' in body ? body.schedule_steps : null) ?? 'schedule_steps is invalid' }, 400)
  }

  const repeatHours = 'repeat_hours' in body ? parseRepeatHours(body.repeat_hours) : med.repeat_hours
  if (repeatHours === 'invalid') {
    return c.json({ error: `repeat_hours must be a whole number ${REPEAT_HOURS_MIN}–${REPEAT_HOURS_MAX}` }, 400)
  }
  const important = asNeeded ? 0 : ('important' in body ? (truthy(body.important) ? 1 : 0) : med.important)

  const dose = taper ? null : ('dose' in body ? (body.dose?.trim().slice(0, 100) ?? null) : med.dose)
  const endDate = steps ? taperEndDate(startDate, reminderTime, steps)
    : ('end_date' in body ? (body.end_date ?? null) : med.end_date)
  const requestedMode = body.schedule_mode === 'fixed' || body.schedule_mode === 'interval'
    ? body.schedule_mode : (med.schedule_mode ?? 'fixed')
  const scheduleMode = supportsIntervalMode(frequency, dayOfMonth) ? requestedMode : 'fixed'
  const stepsJson = steps ? JSON.stringify(steps) : null

  await c.env.DB.prepare(
    `UPDATE medications
     SET name=?, type=?, dose=?, frequency=?, frequency_days=?, reminder_time=?,
         start_date=?, end_date=?, doses_total=?, notes=?, is_active=?,
         doses_remaining=?, refill_alert_threshold=?, schedule_mode=?,
         day_of_month=?, schedule_steps=?, important=?, repeat_hours=?, updated_at=datetime('now')
     WHERE id = ?`
  ).bind(
    name, type, dose, frequency, frequencyDays, reminderTime,
    startDate, endDate, dosesTotal, notes, isActive,
    dosesRemaining, refillThreshold, scheduleMode,
    dayOfMonth, stepsJson, important, repeatHours, id,
  ).run()

  // Reconcile unresolved doses from the start of the user's local day onward.
  // "Today" is the user's local day — a UTC boundary deletes/keeps the wrong
  // doses for users editing within a few hours of UTC midnight.
  const userRow = await c.env.DB.prepare('SELECT timezone FROM users WHERE id = ?').bind(userId).first<{ timezone: string | null }>()
  const tz = userRow?.timezone ?? null
  const todayLocal = userLocalToday(tz)
  const todayStartUTC = tz ? localToUTC(todayLocal, '00:00', tz) : `${todayLocal} 00:00:00`

  if (isActive && !asNeeded) {
    await syncFutureDoses(c.env.DB, {
      id, start_date: startDate, reminder_time: reminderTime, frequency, frequency_days: frequencyDays,
      end_date: endDate, schedule_mode: scheduleMode, day_of_month: dayOfMonth, schedule_steps: stepsJson,
    }, tz, todayStartUTC, true)
  } else {
    await c.env.DB.prepare(
      `DELETE FROM medication_doses
       WHERE medication_id = ? AND administered_at IS NULL AND skipped = 0
         AND due_at >= ?`
    ).bind(id, todayStartUTC).run()
  }

  const updated = await c.env.DB.prepare('SELECT * FROM medications WHERE id = ?').bind(id).first()
  return c.json(updated)
})

// POST /api/medications/:id/log-dose — PRN administration log.
// As-needed items have no schedule and no dose rows; this records an ad-hoc
// "I gave a dose now" event so PRN history is visible and shareable.
medications.post('/medications/:id/log-dose', async (c) => {
  const userId = c.get('userId')
  const id = c.req.param('id')
  const body = await c.req.json<{ given_at?: string; notes?: string }>()
    .catch(() => ({} as { given_at?: string; notes?: string }))

  const med = await c.env.DB.prepare(
    'SELECT cat_id, frequency FROM medications WHERE id = ? AND is_active = 1'
  ).bind(id).first<{ cat_id: string; frequency: string }>()
  if (!med) return c.json({ error: 'Not found' }, 404)
  if (!isAsNeeded(med.frequency)) {
    return c.json({ error: 'log-dose is only for as-needed items — scheduled items use dose administer' }, 400)
  }
  const role = await getCatRole(c.env.DB, med.cat_id, userId)
  if (!role || !hasRole(role, 'contributor')) return c.json({ error: 'Not found' }, 404)

  const givenAt = (body.given_at ?? new Date().toISOString())
    .replace('T', ' ').replace('Z', '').slice(0, 19)

  // UNIQUE(medication_id, due_at) doubles as a double-tap guard.
  const result = await c.env.DB.prepare(
    `INSERT OR IGNORE INTO medication_doses (medication_id, due_at, administered_at, notes)
     VALUES (?, ?, ?, ?)`
  ).bind(id, givenAt, givenAt, body.notes?.trim().slice(0, 1000) ?? null).run()
  if (!result.meta.changes) return c.json({ error: 'Already logged at this time' }, 409)

  const dose = await c.env.DB.prepare(
    'SELECT * FROM medication_doses WHERE medication_id = ? AND due_at = ?'
  ).bind(id, givenAt).first()
  return c.json(dose, 201)
})

// DELETE /api/medications/:id — archive (soft delete)
medications.delete('/medications/:id', async (c) => {
  const userId = c.get('userId')
  const id = c.req.param('id')

  const delMed = await c.env.DB.prepare('SELECT cat_id FROM medications WHERE id = ?').bind(id).first<{ cat_id: string }>()
  if (!delMed) return c.json({ error: 'Not found' }, 404)
  const delRole = await getCatRole(c.env.DB, delMed.cat_id, userId)
  if (!delRole) return c.json({ error: 'Not found' }, 404)
  if (!hasRole(delRole, 'editor')) return c.json({ error: 'Editor access required' }, 403)

  await c.env.DB.prepare(
    `UPDATE medications SET is_active = 0, updated_at = datetime('now') WHERE id = ?`
  ).bind(id).run()

  return c.json({ success: true })
})

// ---------------------------------------------------------------------------
// Notification inbox
// ---------------------------------------------------------------------------

// Compute the UTC boundaries of "today" in the user's timezone.
// Returns { todayStartUTC, tomorrowStartUTC, weekEndUTC, nowUTC } as 'YYYY-MM-DD HH:MM:00' strings.
function userDateBoundaries(timezone: string | null): {
  nowUTC: string
  todayStartUTC: string
  tomorrowStartUTC: string
  weekEndUTC: string
} {
  const now = new Date()
  const nowUTC = now.toISOString().replace('T', ' ').slice(0, 19)

  if (!timezone) {
    // No timezone — fall back to UTC dates
    const todayStr = now.toISOString().slice(0, 10)
    const tom = new Date(now.getTime() + 86400000)
    const weekEnd = new Date(now.getTime() + 8 * 86400000)
    return {
      nowUTC,
      todayStartUTC: `${todayStr} 00:00:00`,
      tomorrowStartUTC: `${tom.toISOString().slice(0, 10)} 00:00:00`,
      weekEndUTC: `${weekEnd.toISOString().slice(0, 10)} 00:00:00`,
    }
  }

  // Get user's local "today" date string using Intl
  const localParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now)
  const get = (type: string) => localParts.find(p => p.type === type)?.value ?? ''
  const localToday = `${get('year')}-${get('month')}-${get('day')}`

  // Convert local midnight boundaries to UTC using localToUTC
  const todayStartUTC = localToUTC(localToday, '00:00', timezone)

  // Tomorrow in user's timezone
  const localTomDate = new Date(`${localToday}T12:00:00Z`)
  localTomDate.setUTCDate(localTomDate.getUTCDate() + 1)
  const tomorrowStr = localTomDate.toISOString().slice(0, 10)
  const tomorrowStartUTC = localToUTC(tomorrowStr, '00:00', timezone)

  // 8 days from today (end of 7-day upcoming window)
  const localWeekDate = new Date(`${localToday}T12:00:00Z`)
  localWeekDate.setUTCDate(localWeekDate.getUTCDate() + 8)
  const weekEndStr = localWeekDate.toISOString().slice(0, 10)
  const weekEndUTC = localToUTC(weekEndStr, '00:00', timezone)

  return { nowUTC, todayStartUTC, tomorrowStartUTC, weekEndUTC }
}

// GET /api/notifications
medications.get('/notifications', async (c) => {
  const userId = c.get('userId')

  const hhFilter = `(
      c.household_id IN (
        SELECT household_id FROM household_members WHERE user_id = ? AND status = 'active'
      ) OR (c.user_id = ? AND c.household_id IS NULL)
    )`

  // Look up user timezone for timezone-aware categorization
  const userRow = await c.env.DB.prepare('SELECT timezone FROM users WHERE id = ?').bind(userId).first<{ timezone: string | null }>()
  const { nowUTC, todayStartUTC, tomorrowStartUTC, weekEndUTC } = userDateBoundaries(userRow?.timezone ?? null)

  const [overdueR, todayR, upcomingR, refillR] = await Promise.all([
    // Overdue: due_at < now and not administered and not skipped
    c.env.DB.prepare(
      `SELECT d.*, m.name AS med_name, COALESCE(d.dose_amount, m.dose) AS dose, m.type AS med_type,
              c.name AS cat_name, c.id AS cat_id
       FROM medication_doses d
       JOIN medications m ON m.id = d.medication_id
       JOIN cats c ON c.id = m.cat_id
       WHERE ${hhFilter} AND m.is_active = 1
         AND d.due_at < ?
         AND d.administered_at IS NULL AND d.skipped = 0 AND d.missed = 0
       ORDER BY d.due_at ASC LIMIT 50`
    ).bind(userId, userId, nowUTC).all(),

    // Due today: due_at >= now AND within today in user's timezone
    c.env.DB.prepare(
      `SELECT d.*, m.name AS med_name, COALESCE(d.dose_amount, m.dose) AS dose, m.type AS med_type,
              c.name AS cat_name, c.id AS cat_id
       FROM medication_doses d
       JOIN medications m ON m.id = d.medication_id
       JOIN cats c ON c.id = m.cat_id
       WHERE ${hhFilter} AND m.is_active = 1
         AND d.due_at >= ?
         AND d.due_at >= ? AND d.due_at < ?
         AND d.administered_at IS NULL AND d.skipped = 0 AND d.missed = 0
       ORDER BY d.due_at ASC LIMIT 50`
    ).bind(userId, userId, nowUTC, todayStartUTC, tomorrowStartUTC).all(),

    // Upcoming: after today in user's timezone, within 7 days
    c.env.DB.prepare(
      `SELECT d.*, m.name AS med_name, COALESCE(d.dose_amount, m.dose) AS dose, m.type AS med_type,
              c.name AS cat_name, c.id AS cat_id
       FROM medication_doses d
       JOIN medications m ON m.id = d.medication_id
       JOIN cats c ON c.id = m.cat_id
       WHERE ${hhFilter} AND m.is_active = 1
         AND d.due_at >= ?
         AND d.due_at < ?
         AND d.administered_at IS NULL AND d.skipped = 0 AND d.missed = 0
       ORDER BY d.due_at ASC LIMIT 50`
    ).bind(userId, userId, tomorrowStartUTC, weekEndUTC).all(),

    // Refill alerts: doses_remaining <= threshold (PRN items excluded — unpredictable consumption)
    c.env.DB.prepare(
      `SELECT m.*, c.name AS cat_name, c.id AS cat_id
       FROM medications m
       JOIN cats c ON c.id = m.cat_id
       WHERE ${hhFilter} AND m.is_active = 1
         AND m.frequency != 'as_needed'
         AND m.doses_remaining IS NOT NULL
         AND m.refill_alert_threshold IS NOT NULL
         AND m.doses_remaining <= m.refill_alert_threshold
         AND m.doses_remaining > 0`
    ).bind(userId, userId).all(),
  ])

  return c.json({
    overdue: overdueR.results,
    due_today: todayR.results,
    upcoming: upcomingR.results,
    refill_alerts: refillR.results,
  })
})

// ---------------------------------------------------------------------------
// Dose actions
// ---------------------------------------------------------------------------

// POST /api/doses/:id/administer
medications.post('/doses/:id/administer', async (c) => {
  const userId = c.get('userId')
  const doseId = c.req.param('id')
  const body = await c.req.json<{ administered_at?: string; notes?: string }>().catch(() => ({} as { administered_at?: string; notes?: string }))

  const dose = await c.env.DB.prepare(
    `SELECT d.id AS dose_id, d.administered_at, m.cat_id, m.user_id AS med_user_id, m.doses_remaining,
            ${SCHEDULE_COLUMNS}
     FROM medication_doses d
     JOIN medications m ON m.id = d.medication_id
     WHERE d.id = ?`
  ).bind(doseId).first<ScheduleMed & {
    dose_id: string; administered_at: string | null; cat_id: string
    med_user_id: string; doses_remaining: number | null
  }>()
  if (!dose) return c.json({ error: 'Not found' }, 404)
  const adminRole = await getCatRole(c.env.DB, dose.cat_id, userId)
  if (!adminRole || !hasRole(adminRole, 'contributor')) return c.json({ error: 'Not found' }, 404)

  const administeredAt = (body.administered_at ?? new Date().toISOString())
    .replace('T', ' ').replace('Z', '').slice(0, 19)
  const firstAdministration = dose.administered_at === null
  await c.env.DB.prepare(
    `UPDATE medication_doses
     SET administered_at = ?, notes = ?, skipped = 0, missed = 0
     WHERE id = ?`
  ).bind(administeredAt, body.notes?.trim().slice(0, 1000) ?? null, doseId).run()

  // Stock tracking: giving a dose consumes one (only on first administration)
  if (firstAdministration && dose.doses_remaining !== null && dose.doses_remaining > 0) {
    await c.env.DB.prepare(
      'UPDATE medications SET doses_remaining = doses_remaining - 1 WHERE id = ?'
    ).bind(dose.id).run()
  }

  // Interval anchoring: the next dose is due one interval after this one was
  // actually given, not on the original start_date grid.
  if (firstAdministration && reanchors(dose)) {
    const owner = await c.env.DB.prepare('SELECT timezone FROM users WHERE id = ?')
      .bind(dose.med_user_id).first<{ timezone: string | null }>()
    await syncFutureDoses(c.env.DB, dose, owner?.timezone ?? null)
  }

  const updated = await c.env.DB.prepare(
    'SELECT * FROM medication_doses WHERE id = ?'
  ).bind(doseId).first()
  return c.json(updated)
})

// POST /api/doses/:id/skip
medications.post('/doses/:id/skip', async (c) => {
  const userId = c.get('userId')
  const doseId = c.req.param('id')
  const body = await c.req.json<{ skip_reason?: string }>().catch(() => ({} as { skip_reason?: string }))

  const skipDose = await c.env.DB.prepare(
    `SELECT d.id, m.cat_id FROM medication_doses d
     JOIN medications m ON m.id = d.medication_id
     WHERE d.id = ?`
  ).bind(doseId).first<{ id: string; cat_id: string }>()
  if (!skipDose) return c.json({ error: 'Not found' }, 404)
  const skipRole = await getCatRole(c.env.DB, skipDose.cat_id, userId)
  if (!skipRole || !hasRole(skipRole, 'contributor')) return c.json({ error: 'Not found' }, 404)

  await c.env.DB.prepare(
    `UPDATE medication_doses
     SET skipped = 1, skip_reason = ?, administered_at = NULL, missed = 0
     WHERE id = ?`
  ).bind(body.skip_reason?.trim().slice(0, 500) ?? null, doseId).run()

  const updated = await c.env.DB.prepare(
    'SELECT * FROM medication_doses WHERE id = ?'
  ).bind(doseId).first()
  return c.json(updated)
})

// POST /api/doses/:id/snooze — defer a due/overdue dose (WP4g).
// Sets snoozed_until and clears notification_sent_at so the hourly cron
// re-pings once snoozed_until passes. Server is the source of truth so
// snooze is visible to all household members and suppresses the 24h follow-up
// until it elapses.
medications.post('/doses/:id/snooze', async (c) => {
  const userId = c.get('userId')
  const doseId = c.req.param('id')
  const body = await c.req.json<{ minutes?: number }>().catch(() => ({} as { minutes?: number }))

  const dose = await c.env.DB.prepare(
    `SELECT d.id, d.administered_at, d.skipped, d.missed, m.cat_id
     FROM medication_doses d
     JOIN medications m ON m.id = d.medication_id
     WHERE d.id = ?`
  ).bind(doseId).first<{
    id: string; administered_at: string | null; skipped: number; missed: number; cat_id: string
  }>()
  if (!dose) return c.json({ error: 'Not found' }, 404)
  const role = await getCatRole(c.env.DB, dose.cat_id, userId)
  if (!role || !hasRole(role, 'contributor')) return c.json({ error: 'Not found' }, 404)
  // Can't snooze a dose that's already resolved (given / skipped / expired-to-missed).
  // The missed guard also enforces "snooze can't resurrect a WP1c-expired dose".
  if (dose.administered_at !== null || dose.skipped === 1 || dose.missed === 1) {
    return c.json({ error: 'Dose already resolved' }, 409)
  }

  // Default 1h; clamp to [1 min, 24h].
  const minutes = Math.min(Math.max(Math.round(Number(body.minutes) || 60), 1), 1440)
  const snoozedUntil = new Date(Date.now() + minutes * 60000)
    .toISOString().replace('T', ' ').slice(0, 19)
  await c.env.DB.prepare(
    `UPDATE medication_doses SET snoozed_until = ?, notification_sent_at = NULL WHERE id = ?`
  ).bind(snoozedUntil, doseId).run()

  return c.json({ snoozed_until: snoozedUntil })
})

// PUT /api/medications/:id/mute — per-user push mute for a care item
// (PRD-actionable-notifications Phase C). Mutes reminders for the CALLER only;
// schedule and other members' notifications are untouched. Any household member
// who can see the cat can mute it for themselves (Viewer+).
medications.put('/medications/:id/mute', async (c) => {
  const userId = c.get('userId')
  const medId = c.req.param('id')
  const body = await c.req.json<{ muted?: unknown }>().catch(() => ({} as { muted?: unknown }))
  if (typeof body.muted !== 'boolean') {
    return c.json({ error: 'muted (boolean) is required' }, 400)
  }

  const med = await c.env.DB.prepare('SELECT cat_id FROM medications WHERE id = ?')
    .bind(medId).first<{ cat_id: string }>()
  if (!med) return c.json({ error: 'Not found' }, 404)
  const role = await getCatRole(c.env.DB, med.cat_id, userId)
  if (!role) return c.json({ error: 'Not found' }, 404)

  if (body.muted) {
    await c.env.DB.prepare(
      `INSERT INTO care_item_mutes (user_id, medication_id) VALUES (?, ?)
       ON CONFLICT (user_id, medication_id) DO NOTHING`
    ).bind(userId, medId).run()
  } else {
    await c.env.DB.prepare(
      `DELETE FROM care_item_mutes WHERE user_id = ? AND medication_id = ?`
    ).bind(userId, medId).run()
  }
  return c.json({ muted: body.muted })
})

// POST /api/doses/bulk — bulk administer/skip, used by "Mark all given" /
// "Dismiss all" on the overdue inbox.
medications.post('/doses/bulk', async (c) => {
  const userId = c.get('userId')
  const body = await c.req.json<{ dose_ids?: unknown; action?: string }>()
    .catch(() => ({} as { dose_ids?: unknown; action?: string }))
  const doseIds = Array.isArray(body.dose_ids)
    ? body.dose_ids.filter((x): x is string => typeof x === 'string').slice(0, 100)
    : []
  if (doseIds.length === 0) return c.json({ error: 'dose_ids required' }, 400)
  if (body.action !== 'administer' && body.action !== 'skip') {
    return c.json({ error: "action must be 'administer' or 'skip'" }, 400)
  }

  const placeholders = doseIds.map(() => '?').join(',')
  const rows = await c.env.DB.prepare(
    `SELECT d.id, d.administered_at, m.cat_id, m.id AS medication_id, m.doses_remaining
     FROM medication_doses d JOIN medications m ON m.id = d.medication_id
     WHERE d.id IN (${placeholders})`
  ).bind(...doseIds).all<{
    id: string; administered_at: string | null; cat_id: string
    medication_id: string; doses_remaining: number | null
  }>()

  // Authorize once per cat
  const allowedCats = new Map<string, boolean>()
  for (const row of rows.results) {
    if (!allowedCats.has(row.cat_id)) {
      const role = await getCatRole(c.env.DB, row.cat_id, userId)
      allowedCats.set(row.cat_id, !!role && hasRole(role, 'contributor'))
    }
  }
  const authorized = rows.results.filter(r => allowedCats.get(r.cat_id))
  if (authorized.length === 0) return c.json({ error: 'Not found' }, 404)

  if (body.action === 'administer') {
    // Catch-up semantics: the dose was given around when it was due but never
    // logged, so record it at its due time. No interval re-anchoring here —
    // this is history repair, not a schedule change.
    const stmt = c.env.DB.prepare(
      `UPDATE medication_doses SET administered_at = due_at, skipped = 0, missed = 0
       WHERE id = ? AND administered_at IS NULL`
    )
    await c.env.DB.batch(authorized.map(r => stmt.bind(r.id)))
    const byMed = new Map<string, number>()
    for (const r of authorized) {
      if (r.administered_at === null && r.doses_remaining !== null) {
        byMed.set(r.medication_id, (byMed.get(r.medication_id) ?? 0) + 1)
      }
    }
    for (const [medId, count] of byMed) {
      await c.env.DB.prepare(
        'UPDATE medications SET doses_remaining = MAX(0, doses_remaining - ?) WHERE id = ? AND doses_remaining IS NOT NULL'
      ).bind(count, medId).run()
    }
  } else {
    const stmt = c.env.DB.prepare(
      `UPDATE medication_doses SET skipped = 1, skip_reason = 'dismissed', administered_at = NULL, missed = 0
       WHERE id = ? AND administered_at IS NULL`
    )
    await c.env.DB.batch(authorized.map(r => stmt.bind(r.id)))
  }

  return c.json({ updated: authorized.length })
})

export default medications
