/**
 * Shared care item (medication) form logic — pure functions, no React dependency.
 *
 * Platform-specific hooks (app/frontend) use these to avoid duplicating
 * validation, preset application, payload building, and medication hydration.
 * Schedule rules live in ./schedule.ts (PRD-care-schedules).
 */

import type { Medication, MedicationDose, MedicationInput } from './types'
import type { MedicationPreset } from './medicationPresets'
import { isAsNeeded } from './constants'
import { todayLocalDate, roundToHour } from './formatting'
import {
  type TaperStep, type ScheduleSpec, type DescribeFormatters,
  parseSteps, validateSteps, supportsIntervalMode, isTaper, describeSchedule, taperEndDate,
  REPEAT_HOURS_DEFAULT, REPEAT_HOURS_MIN, REPEAT_HOURS_MAX,
} from './schedule'

// ---------------------------------------------------------------------------
// Form field defaults
// ---------------------------------------------------------------------------

/** One taper step as edited in the form (numbers kept as text while typing). */
export interface StepFields {
  dose: string
  everyHours: string
  days: string
}

export interface CareItemFields {
  name: string
  type: string
  dose: string
  frequency: string
  frequencyDays: string
  /** '1'–'31' for calendar-monthly. */
  dayOfMonth: string
  steps: StepFields[]
  reminderTime: string
  startDate: string
  endDate: string
  dosesTotal: string
  notes: string
  dosesRemaining: string
  refillThreshold: string
  scheduleMode: string
  important: boolean
  repeatHours: string
}

export const EMPTY_STEP: StepFields = { dose: '', everyHours: '24', days: '' }

export const CARE_ITEM_DEFAULTS: CareItemFields = {
  name: '',
  type: 'other',
  dose: '',
  frequency: 'monthly',
  frequencyDays: '30',
  dayOfMonth: String(new Date().getDate()),
  steps: [],
  reminderTime: '09:00',
  startDate: todayLocalDate(),
  endDate: '',
  dosesTotal: '',
  notes: '',
  dosesRemaining: '',
  refillThreshold: '',
  scheduleMode: 'fixed',
  important: false,
  repeatHours: String(REPEAT_HOURS_DEFAULT),
}

/**
 * Default schedule anchoring per frequency. Interval-driven care (custom
 * frequency, e.g. sub-q fluids every 3 days) re-anchors from the last given
 * dose; calendar-style frequencies stay anchored to the start date.
 * Approved decision, PRD-medication-reminders (2026-07-02).
 */
export function defaultScheduleMode(frequency: string): 'fixed' | 'interval' {
  return frequency === 'custom' ? 'interval' : 'fixed'
}

/**
 * Whether the schedule-mode choice applies to this frequency at all. In the
 * forms "monthly" is always calendar-monthly, which is pinned to its day.
 */
export function scheduleModeApplies(frequency: string): boolean {
  return supportsIntervalMode(frequency) && frequency !== 'monthly'
}

/** True when the chosen start date is before today (local) — the past-dose prompt case. */
export function isPastStartDate(startDate: string): boolean {
  return !!startDate && startDate < todayLocalDate()
}

/** Day of the month of a YYYY-MM-DD date, as form text ('1'–'31'). */
export function dayOfMonthOf(date: string): string {
  const d = parseInt(date.slice(8, 10), 10)
  return Number.isInteger(d) && d >= 1 && d <= 31 ? String(d) : '1'
}

/**
 * Apply a new "how often" choice, filling in what that choice needs so the
 * form is never left in a half-configured state.
 */
export function changeFrequency(fields: CareItemFields, frequency: string): CareItemFields {
  return {
    ...fields,
    frequency,
    scheduleMode: defaultScheduleMode(frequency),
    dayOfMonth: frequency === 'monthly' && !fields.dayOfMonth
      ? dayOfMonthOf(fields.startDate || todayLocalDate())
      : fields.dayOfMonth,
    // A taper starts with one step carrying whatever amount was already typed.
    steps: isTaper(frequency) && fields.steps.length === 0
      ? [{ ...EMPTY_STEP, dose: fields.dose }]
      : fields.steps,
  }
}

/**
 * Apply a new start date. A monthly item's day follows it as long as the two
 * still agree — picking "Jan 1" should mean the 1st — but a day the user chose
 * separately is left alone.
 */
export function changeStartDate(fields: CareItemFields, startDate: string): CareItemFields {
  const followed = !fields.dayOfMonth || fields.dayOfMonth === dayOfMonthOf(fields.startDate || todayLocalDate())
  return {
    ...fields,
    startDate,
    dayOfMonth: followed && startDate ? dayOfMonthOf(startDate) : fields.dayOfMonth,
  }
}

// ---------------------------------------------------------------------------
// Hydrate form from an existing medication
// ---------------------------------------------------------------------------

export function hydrateFromMedication(med: Medication & { doses?: MedicationDose[] }): CareItemFields {
  const steps = parseSteps(med.schedule_steps) ?? []
  return {
    name: med.name,
    type: med.type,
    dose: med.dose ?? '',
    frequency: med.frequency,
    frequencyDays: String(med.frequency_days ?? 30),
    // A legacy monthly item (30-day interval) opens as calendar-monthly on its start day.
    dayOfMonth: med.day_of_month != null
      ? String(med.day_of_month)
      : (med.frequency === 'monthly' ? dayOfMonthOf(med.start_date) : ''),
    steps: steps.map(s => ({ dose: s.dose, everyHours: String(s.every_hours), days: String(s.days) })),
    reminderTime: roundToHour(med.reminder_time),
    startDate: med.start_date,
    endDate: med.end_date ?? '',
    dosesTotal: med.doses_total != null ? String(med.doses_total) : '',
    notes: med.notes ?? '',
    dosesRemaining: med.doses_remaining != null ? String(med.doses_remaining) : '',
    refillThreshold: med.refill_alert_threshold != null ? String(med.refill_alert_threshold) : '',
    scheduleMode: med.schedule_mode ?? defaultScheduleMode(med.frequency),
    important: med.important === 1,
    repeatHours: String(med.repeat_hours ?? REPEAT_HOURS_DEFAULT),
  }
}

// ---------------------------------------------------------------------------
// Apply a preset
// ---------------------------------------------------------------------------

export function applyPresetToFields(fields: CareItemFields, preset: MedicationPreset): CareItemFields {
  return {
    ...changeFrequency(fields, preset.frequency),
    name: preset.name,
    type: preset.type,
    frequencyDays: preset.frequency_days ? String(preset.frequency_days) : fields.frequencyDays,
    notes: preset.notes ?? fields.notes,
  }
}

// ---------------------------------------------------------------------------
// Taper steps
// ---------------------------------------------------------------------------

/** Form steps → API steps. Entries that don't parse become NaN and fail validation. */
export function stepsFromFields(steps: StepFields[]): TaperStep[] {
  return steps.map(s => ({
    dose: s.dose.trim(),
    every_hours: parseInt(s.everyHours, 10),
    days: /^\d+$/.test(s.days.trim()) ? parseInt(s.days, 10) : NaN,
  }))
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export function validateCareItem(fields: CareItemFields): string | null {
  if (!fields.name.trim()) return 'Name is required'
  if (isAsNeeded(fields.frequency)) return null
  if (!fields.startDate) return 'Start date is required'
  if (fields.frequency === 'custom') {
    const n = parseInt(fields.frequencyDays, 10)
    if (!Number.isInteger(n) || n < 1 || n > 3650) return 'Enter how many days between doses (1–3650)'
  }
  if (fields.frequency === 'monthly') {
    const d = parseInt(fields.dayOfMonth, 10)
    if (!Number.isInteger(d) || d < 1 || d > 31) return 'Choose the day of the month (1–31)'
  }
  if (isTaper(fields.frequency)) {
    const stepError = validateSteps(stepsFromFields(fields.steps))
    if (stepError) return stepError
  }
  if (fields.important) {
    const h = parseInt(fields.repeatHours, 10)
    if (!Number.isInteger(h) || h < REPEAT_HOURS_MIN || h > REPEAT_HOURS_MAX) {
      return `Repeat reminders every ${REPEAT_HOURS_MIN}–${REPEAT_HOURS_MAX} hours`
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// Schedule summary
// ---------------------------------------------------------------------------

/** The schedule the form currently describes. */
export function scheduleSpecFromFields(fields: CareItemFields): ScheduleSpec {
  const steps = isTaper(fields.frequency) ? stepsFromFields(fields.steps) : null
  return {
    frequency: fields.frequency,
    frequency_days: fields.frequency === 'custom' ? parseInt(fields.frequencyDays, 10) || null : null,
    day_of_month: fields.frequency === 'monthly' ? parseInt(fields.dayOfMonth, 10) || null : null,
    steps,
    reminder_time: fields.reminderTime,
    start_date: fields.startDate,
    end_date: fields.endDate || null,
  }
}

/** Plain-language summary shown under the schedule; '' while incomplete. */
export function describeCareItemSchedule(fields: CareItemFields, fmt: DescribeFormatters): string {
  const spec = scheduleSpecFromFields(fields)
  let text = describeSchedule(spec, fmt)
  if (text && !isAsNeeded(fields.frequency) && !isTaper(fields.frequency)) {
    if (fields.startDate > todayLocalDate()) text += ` Starts ${fmt.date(fields.startDate)}.`
    if (fields.endDate) text += ` Stops after ${fmt.date(fields.endDate)}.`
  }
  return text
}

/** Last dose date of the taper in the form, or '' while the steps are incomplete. */
export function taperEndFromFields(fields: CareItemFields): string {
  const steps = stepsFromFields(fields.steps)
  if (!isTaper(fields.frequency) || validateSteps(steps) !== null || !fields.startDate) return ''
  return taperEndDate(fields.startDate, fields.reminderTime, steps)
}

// ---------------------------------------------------------------------------
// Build API payload
// ---------------------------------------------------------------------------

export function buildCareItemPayload(
  fields: CareItemFields,
  catId: string,
  firstDoseGiven?: boolean,
): MedicationInput {
  const asNeeded = isAsNeeded(fields.frequency)
  const taper = isTaper(fields.frequency)
  const monthly = fields.frequency === 'monthly'
  const repeat = parseInt(fields.repeatHours, 10)
  return {
    cat_id: catId,
    name: fields.name.trim(),
    type: fields.type,
    // A taper's amounts live on its steps.
    dose: taper ? null : (fields.dose.trim() || null),
    frequency: fields.frequency,
    frequency_days: fields.frequency === 'custom' ? parseInt(fields.frequencyDays, 10) || null : null,
    day_of_month: monthly ? parseInt(fields.dayOfMonth, 10) || null : null,
    schedule_steps: taper ? stepsFromFields(fields.steps) : null,
    reminder_time: fields.reminderTime,
    start_date: fields.startDate || todayLocalDate(),
    // The server derives a taper's end date from its steps.
    end_date: asNeeded || taper ? null : (fields.endDate || null),
    doses_total: asNeeded ? null : (fields.dosesTotal ? parseInt(fields.dosesTotal, 10) || null : null),
    notes: fields.notes.trim() || null,
    doses_remaining: asNeeded ? null : (fields.dosesRemaining ? parseInt(fields.dosesRemaining, 10) || null : null),
    refill_alert_threshold: asNeeded ? null : (fields.refillThreshold ? parseInt(fields.refillThreshold, 10) || null : null),
    schedule_mode: scheduleModeApplies(fields.frequency)
      ? (fields.scheduleMode === 'interval' ? 'interval' : 'fixed')
      : 'fixed',
    important: asNeeded ? false : fields.important,
    repeat_hours: Number.isInteger(repeat) && repeat >= REPEAT_HOURS_MIN && repeat <= REPEAT_HOURS_MAX
      ? repeat : REPEAT_HOURS_DEFAULT,
    ...(firstDoseGiven !== undefined ? { first_dose_given: firstDoseGiven } : {}),
  }
}
