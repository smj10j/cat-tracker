/**
 * Care-item schedule engine — pure, shared by worker/ (dose generation) and the
 * clients (form validation and the plain-language schedule summary).
 * See docs/PRDs/PRD-care-schedules.md.
 *
 * Everything here is in the owner's LOCAL wall-clock time ('YYYY-MM-DD' + 'HH:MM').
 * The Worker converts each occurrence to UTC for storage, date by date, so a
 * 9 AM dose stays at 9 AM across a DST change.
 *
 * No clinical content: a taper is whatever the vet prescribed, stored verbatim.
 */

import { isAsNeeded } from './constants'

// ---------------------------------------------------------------------------
// Types and limits
// ---------------------------------------------------------------------------

/** One step of a tapering course: `dose` every `every_hours` for `days` days. */
export interface TaperStep {
  dose: string
  every_hours: number
  days: number
}

/** Intervals a taper step may use (hours). */
export const TAPER_INTERVAL_HOURS = [6, 8, 12, 24, 48, 72, 168] as const
export const TAPER_INTERVAL_LABELS: Record<number, string> = {
  6: 'Every 6 hours',
  8: 'Every 8 hours',
  12: 'Every 12 hours',
  24: 'Once a day',
  48: 'Every other day',
  72: 'Every 3 days',
  168: 'Once a week',
}
export const TAPER_MAX_STEPS = 8
export const TAPER_MAX_DAYS = 365
export const TAPER_DOSE_MAX_LENGTH = 100

/** Persistent-reminder repeat interval bounds (hours). */
export const REPEAT_HOURS_MIN = 1
export const REPEAT_HOURS_MAX = 24
export const REPEAT_HOURS_DEFAULT = 6

export interface ScheduleSpec {
  frequency: string
  frequency_days: number | null
  /** 1–31; with frequency 'monthly' the dose falls on this day (last day of a shorter month). */
  day_of_month?: number | null
  /** With frequency 'taper'. */
  steps?: TaperStep[] | null
  reminder_time: string // HH:MM
  start_date: string    // YYYY-MM-DD
  end_date: string | null
}

export interface Occurrence {
  date: string        // YYYY-MM-DD (local)
  time: string        // HH:MM (local)
  dose: string | null // per-dose amount (taper steps); null = the care item's own
}

// ---------------------------------------------------------------------------
// Date helpers (date-only / wall-clock arithmetic in UTC — no DST drift)
// ---------------------------------------------------------------------------

function dateMs(date: string): number {
  return Date.UTC(
    parseInt(date.slice(0, 4), 10),
    parseInt(date.slice(5, 7), 10) - 1,
    parseInt(date.slice(8, 10), 10),
  )
}

/** Add days to a YYYY-MM-DD string. */
export function addDays(date: string, days: number): string {
  return new Date(dateMs(date) + days * 86400000).toISOString().slice(0, 10)
}

/** Days in a month; `month` is 1–12. */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function clampDayOfMonth(v: unknown): number | null {
  const n = typeof v === 'number' ? v : NaN
  return Number.isInteger(n) && n >= 1 && n <= 31 ? n : null
}

function hm(time: string): { h: number; m: number } {
  const [hStr, mStr] = time.split(':')
  const h = parseInt(hStr ?? '9', 10)
  const m = parseInt(mStr ?? '0', 10)
  return { h: Number.isFinite(h) ? h : 9, m: Number.isFinite(m) ? m : 0 }
}

const pad = (n: number) => String(n).padStart(2, '0')

// ---------------------------------------------------------------------------
// Frequency helpers
// ---------------------------------------------------------------------------

/** Nominal days between doses. Used for windows and expiry, not for placement. */
export function frequencyToDays(frequency: string, frequencyDays: number | null): number {
  switch (frequency) {
    case 'daily': return 1
    case 'weekly': return 7
    case 'monthly': return 30
    case 'custom': return frequencyDays ?? 1
    default: return 1
  }
}

export function isTaper(frequency: string): boolean {
  return frequency === 'taper'
}

/** Monthly on a set calendar day (vs. the legacy 30-day interval). */
export function isCalendarMonthly(frequency: string, dayOfMonth: number | null | undefined): boolean {
  return frequency === 'monthly' && clampDayOfMonth(dayOfMonth) !== null
}

/**
 * Whether "restart the interval after a dose is given" can apply at all.
 * Calendar-monthly and tapers are pinned to the calendar by definition.
 */
export function supportsIntervalMode(frequency: string, dayOfMonth?: number | null): boolean {
  return !isAsNeeded(frequency) && frequency !== 'twice_daily' && !isTaper(frequency)
    && !isCalendarMonthly(frequency, dayOfMonth)
}

// ---------------------------------------------------------------------------
// Taper steps
// ---------------------------------------------------------------------------

const TAPER_HOURS = new Set<number>(TAPER_INTERVAL_HOURS)

/** Returns an error message, or null when the steps are a valid course. */
export function validateSteps(steps: unknown): string | null {
  if (!Array.isArray(steps) || steps.length === 0) return 'Add at least one step'
  if (steps.length > TAPER_MAX_STEPS) return `A course can have at most ${TAPER_MAX_STEPS} steps`
  let total = 0
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i] as Partial<TaperStep> | null
    const n = i + 1
    if (!s || typeof s !== 'object') return `Step ${n} is invalid`
    if (typeof s.dose !== 'string' || !s.dose.trim()) return `Step ${n}: enter the amount`
    if (s.dose.trim().length > TAPER_DOSE_MAX_LENGTH) return `Step ${n}: the amount is too long`
    if (typeof s.every_hours !== 'number' || !TAPER_HOURS.has(s.every_hours)) return `Step ${n}: choose how often`
    if (typeof s.days !== 'number' || !Number.isInteger(s.days) || s.days < 1 || s.days > TAPER_MAX_DAYS) {
      return `Step ${n}: enter how many days (1–${TAPER_MAX_DAYS})`
    }
    total += s.days
  }
  if (total > TAPER_MAX_DAYS) return `A course can run at most ${TAPER_MAX_DAYS} days`
  return null
}

/** Parse stored/submitted steps (array or JSON string). Null when absent or invalid. */
export function parseSteps(raw: unknown): TaperStep[] | null {
  let value: unknown = raw
  if (typeof raw === 'string') {
    try { value = JSON.parse(raw) } catch { return null }
  }
  if (validateSteps(value) !== null) return null
  return (value as TaperStep[]).map(s => ({ dose: s.dose.trim(), every_hours: s.every_hours, days: s.days }))
}

/** Number of doses in one step. */
export function stepDoseCount(step: TaperStep): number {
  return Math.max(1, Math.ceil((step.days * 24) / step.every_hours))
}

export function taperTotalDays(steps: TaperStep[]): number {
  return steps.reduce((sum, s) => sum + s.days, 0)
}

export function taperTotalDoses(steps: TaperStep[]): number {
  return steps.reduce((sum, s) => sum + stepDoseCount(s), 0)
}

/** Every dose of a taper, in order, in local wall-clock time. */
export function taperOccurrences(startDate: string, reminderTime: string, steps: TaperStep[]): Occurrence[] {
  const { h, m } = hm(reminderTime)
  let stepStart = dateMs(startDate) + h * 3600000 + m * 60000
  const out: Occurrence[] = []
  for (const step of steps) {
    const count = stepDoseCount(step)
    for (let k = 0; k < count; k++) {
      const iso = new Date(stepStart + k * step.every_hours * 3600000).toISOString()
      out.push({ date: iso.slice(0, 10), time: iso.slice(11, 16), dose: step.dose })
    }
    stepStart += step.days * 86400000
  }
  return out
}

/** Local date of the last dose of a taper. */
export function taperEndDate(startDate: string, reminderTime: string, steps: TaperStep[]): string {
  const all = taperOccurrences(startDate, reminderTime, steps)
  return all[all.length - 1]?.date ?? startDate
}

// ---------------------------------------------------------------------------
// Occurrences
// ---------------------------------------------------------------------------

/**
 * Every occurrence of a schedule from `start_date` through min(`end_date`, `windowEnd`),
 * leaving out dates before `windowStart` (a backdated start is an anchor, not a backlog).
 */
export function scheduleOccurrences(
  spec: ScheduleSpec,
  windowEnd: string,
  windowStart: string | null = null,
): Occurrence[] {
  if (isAsNeeded(spec.frequency)) return []

  const end = spec.end_date && spec.end_date < windowEnd ? spec.end_date : windowEnd
  const inWindow = (date: string) => date <= end && (!windowStart || date >= windowStart)
  const out: Occurrence[] = []

  if (isTaper(spec.frequency)) {
    // A taper's own length bounds it; end_date is derived from the steps, so only the window applies.
    const steps = spec.steps ?? []
    for (const occ of taperOccurrences(spec.start_date, spec.reminder_time, steps)) {
      if (occ.date <= windowEnd && (!windowStart || occ.date >= windowStart)) out.push(occ)
    }
    return out
  }

  if (spec.frequency === 'twice_daily') {
    const { h, m } = hm(spec.reminder_time)
    const t1 = `${pad(h)}:${pad(m)}`
    const t2 = `${pad((h + 12) % 24)}:${pad(m)}`
    for (let date = spec.start_date; date <= end; date = addDays(date, 1)) {
      if (!inWindow(date)) continue
      out.push({ date, time: t1, dose: null }, { date, time: t2, dose: null })
    }
    return out
  }

  const dom = spec.frequency === 'monthly' ? clampDayOfMonth(spec.day_of_month) : null
  if (dom !== null) {
    let year = parseInt(spec.start_date.slice(0, 4), 10)
    let month = parseInt(spec.start_date.slice(5, 7), 10)
    for (let i = 0; i < 1200; i++) {
      const date = `${year}-${pad(month)}-${pad(Math.min(dom, daysInMonth(year, month)))}`
      if (date > end) break
      if (date >= spec.start_date && inWindow(date)) out.push({ date, time: spec.reminder_time, dose: null })
      month++
      if (month > 12) { month = 1; year++ }
    }
    return out
  }

  const interval = Math.max(1, frequencyToDays(spec.frequency, spec.frequency_days))
  for (let date = spec.start_date; date <= end; date = addDays(date, interval)) {
    if (inWindow(date)) out.push({ date, time: spec.reminder_time, dose: null })
  }
  return out
}

// ---------------------------------------------------------------------------
// Plain-language summary (shown under the schedule in the forms)
// ---------------------------------------------------------------------------

export function ordinal(n: number): string {
  const rem100 = n % 100
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`
  switch (n % 10) {
    case 1: return `${n}st`
    case 2: return `${n}nd`
    case 3: return `${n}rd`
    default: return `${n}th`
  }
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

/** "every 12 hours", "once a day", … (lower case, for use mid-sentence). */
export function taperIntervalPhrase(everyHours: number): string {
  const label = TAPER_INTERVAL_LABELS[everyHours]
  return label ? label.charAt(0).toLowerCase() + label.slice(1) : `every ${everyHours} hours`
}

/** "0.5 ml every 12 hours for 4 days" */
export function describeStep(step: TaperStep): string {
  return `${step.dose.trim()} ${taperIntervalPhrase(step.every_hours)} for ${plural(step.days, 'day')}`
}

/**
 * A taper's whole plan in one line, for someone who has to follow it (the
 * sitter view): "0.5 ml every 12 hours for 4 days, then … — started Dec 26".
 * Null for anything that is not a valid taper.
 */
export function taperPlanNote(
  med: { frequency: string; schedule_steps?: string | null; start_date: string },
  fmtDate: (ymd: string) => string,
): string | null {
  if (!isTaper(med.frequency)) return null
  const steps = parseSteps(med.schedule_steps)
  if (!steps) return null
  return `${steps.map(describeStep).join(', then ')} — started ${fmtDate(med.start_date)}`
}

export interface DescribeFormatters {
  /** 'HH:MM' → "9 AM" */
  time: (hhmm: string) => string
  /** 'YYYY-MM-DD' → "Jan 2" */
  date: (ymd: string) => string
}

/**
 * One or two plain sentences describing when doses fall. Returns '' when the
 * schedule is not yet complete enough to describe (e.g. a taper with no steps).
 */
export function describeSchedule(spec: ScheduleSpec, fmt: DescribeFormatters): string {
  const at = `at ${fmt.time(spec.reminder_time)}`
  switch (spec.frequency) {
    case 'as_needed':
      return 'No schedule and no reminders — log a dose whenever you give one.'
    case 'daily':
      return `Every day ${at}.`
    case 'twice_daily': {
      const { h, m } = hm(spec.reminder_time)
      return `Twice a day, at ${fmt.time(spec.reminder_time)} and ${fmt.time(`${pad((h + 12) % 24)}:${pad(m)}`)}.`
    }
    case 'weekly': {
      if (!spec.start_date) return `Every week ${at}.`
      const day = WEEKDAYS[new Date(dateMs(spec.start_date)).getUTCDay()]
      return `Every ${day} ${at}.`
    }
    case 'monthly': {
      const dom = clampDayOfMonth(spec.day_of_month)
      if (dom === null) return `Every 30 days ${at}.`
      const short = dom >= 29 ? ' (the last day in shorter months)' : ''
      return `On the ${ordinal(dom)} of every month${short} ${at}.`
    }
    case 'custom': {
      const n = spec.frequency_days
      if (!n || n < 1) return ''
      if (n === 365) return `Once a year ${at}.`
      if (n % 7 === 0 && n >= 14) return `Every ${n / 7} weeks ${at}.`
      return n === 1 ? `Every day ${at}.` : `Every ${n} days ${at}.`
    }
    case 'taper': {
      const steps = spec.steps ?? []
      if (validateSteps(steps) !== null || !spec.start_date) return ''
      const parts = steps.map(describeStep)
      const totalDays = taperTotalDays(steps)
      const end = taperEndDate(spec.start_date, spec.reminder_time, steps)
      return `${parts.join(', then ')}. `
        + `${plural(taperTotalDoses(steps), 'dose')} over ${plural(totalDays, 'day')}, `
        + `first ${at} on ${fmt.date(spec.start_date)}, last on ${fmt.date(end)}.`
    }
    default:
      return ''
  }
}
