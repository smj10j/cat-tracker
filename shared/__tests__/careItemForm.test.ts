import { describe, it, expect } from 'vitest'
import {
  CARE_ITEM_DEFAULTS,
  hydrateFromMedication,
  applyPresetToFields,
  validateCareItem,
  buildCareItemPayload,
  defaultScheduleMode,
  scheduleModeApplies,
  isPastStartDate,
  type CareItemFields,
} from '../lib/careItemForm'
import type { Medication } from '../lib/types'
import type { MedicationPreset } from '../lib/medicationPresets'

const mockMedication: Medication & { doses: [] } = {
  id: 'med-1',
  cat_id: 'cat-1',
  user_id: 'user-1',
  name: 'Revolution Plus',
  type: 'flea',
  dose: '2.5mg',
  frequency: 'custom',
  frequency_days: 30,
  reminder_time: '09:30',
  start_date: '2026-01-15',
  end_date: '2026-12-31',
  is_active: 1,
  doses_total: null,
  doses_remaining: 5,
  refill_alert_threshold: 2,
  next_due_at: null,
  notes: 'Topical',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  doses: [],
}

const mockPreset: MedicationPreset = {
  name: 'Bravecto',
  type: 'flea',
  frequency: 'custom',
  frequency_days: 84,
  notes: 'Topical — lasts 12 weeks',
  category: 'Prevention',
}

describe('CARE_ITEM_DEFAULTS', () => {
  it('has sensible default values', () => {
    expect(CARE_ITEM_DEFAULTS.name).toBe('')
    expect(CARE_ITEM_DEFAULTS.type).toBe('other')
    expect(CARE_ITEM_DEFAULTS.frequency).toBe('monthly')
    expect(CARE_ITEM_DEFAULTS.reminderTime).toBe('09:00')
  })

  it('startDate is today', () => {
    expect(CARE_ITEM_DEFAULTS.startDate).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})

describe('hydrateFromMedication', () => {
  it('populates all fields from a medication', () => {
    const fields = hydrateFromMedication(mockMedication)
    expect(fields.name).toBe('Revolution Plus')
    expect(fields.type).toBe('flea')
    expect(fields.dose).toBe('2.5mg')
    expect(fields.frequency).toBe('custom')
    expect(fields.frequencyDays).toBe('30')
    expect(fields.startDate).toBe('2026-01-15')
    expect(fields.endDate).toBe('2026-12-31')
    expect(fields.notes).toBe('Topical')
    expect(fields.dosesRemaining).toBe('5')
    expect(fields.refillThreshold).toBe('2')
  })

  it('rounds reminder time to nearest hour', () => {
    const fields = hydrateFromMedication(mockMedication)
    // 09:30 rounds up to 10:00
    expect(fields.reminderTime).toBe('10:00')
  })

  it('handles null optional fields', () => {
    const med = { ...mockMedication, dose: null, end_date: null, notes: null, doses_remaining: null, refill_alert_threshold: null }
    const fields = hydrateFromMedication(med)
    expect(fields.dose).toBe('')
    expect(fields.endDate).toBe('')
    expect(fields.notes).toBe('')
    expect(fields.dosesRemaining).toBe('')
    expect(fields.refillThreshold).toBe('')
  })
})

describe('applyPresetToFields', () => {
  it('overwrites name, type, frequency, notes from preset', () => {
    const result = applyPresetToFields(CARE_ITEM_DEFAULTS, mockPreset)
    expect(result.name).toBe('Bravecto')
    expect(result.type).toBe('flea')
    expect(result.frequency).toBe('custom')
    expect(result.frequencyDays).toBe('84')
    expect(result.notes).toBe('Topical — lasts 12 weeks')
  })

  it('preserves fields not in preset', () => {
    const existing: CareItemFields = {
      ...CARE_ITEM_DEFAULTS,
      dose: '5mg',
      startDate: '2026-06-01',
    }
    const result = applyPresetToFields(existing, mockPreset)
    expect(result.dose).toBe('5mg')
    expect(result.startDate).toBe('2026-06-01')
  })

  it('keeps existing notes if preset has no notes', () => {
    const preset: MedicationPreset = { name: 'Custom', type: 'pill', frequency: 'daily', category: 'Medication' }
    const existing = { ...CARE_ITEM_DEFAULTS, notes: 'Keep these notes' }
    const result = applyPresetToFields(existing, preset)
    expect(result.notes).toBe('Keep these notes')
  })
})

describe('validateCareItem', () => {
  it('returns null for valid fields', () => {
    const fields = { ...CARE_ITEM_DEFAULTS, name: 'Test Med', startDate: '2026-01-01' }
    expect(validateCareItem(fields)).toBeNull()
  })

  it('returns error when name is empty', () => {
    expect(validateCareItem(CARE_ITEM_DEFAULTS)).toBe('Name is required')
  })

  it('returns error when name is whitespace', () => {
    const fields = { ...CARE_ITEM_DEFAULTS, name: '   ' }
    expect(validateCareItem(fields)).toBe('Name is required')
  })

  it('returns error when startDate is empty', () => {
    const fields = { ...CARE_ITEM_DEFAULTS, name: 'Test', startDate: '' }
    expect(validateCareItem(fields)).toBe('Start date is required')
  })
})

describe('buildCareItemPayload', () => {
  const validFields: CareItemFields = {
    ...CARE_ITEM_DEFAULTS,
    name: 'Revolution Plus',
    type: 'flea',
    dose: '2.5mg',
    frequency: 'custom',
    frequencyDays: '30',
    reminderTime: '09:00',
    startDate: '2026-01-15',
    endDate: '2026-12-31',
    dosesTotal: '12',
    notes: 'Topical',
    dosesRemaining: '5',
    refillThreshold: '2',
  }

  it('builds correct payload', () => {
    const payload = buildCareItemPayload(validFields, 'cat-1')
    expect(payload.cat_id).toBe('cat-1')
    expect(payload.name).toBe('Revolution Plus')
    expect(payload.type).toBe('flea')
    expect(payload.dose).toBe('2.5mg')
    expect(payload.frequency).toBe('custom')
    expect(payload.frequency_days).toBe(30)
    expect(payload.reminder_time).toBe('09:00')
    expect(payload.start_date).toBe('2026-01-15')
    expect(payload.end_date).toBe('2026-12-31')
    expect(payload.doses_total).toBe(12)
    expect(payload.notes).toBe('Topical')
    expect(payload.doses_remaining).toBe(5)
    expect(payload.refill_alert_threshold).toBe(2)
  })

  it('trims name and dose', () => {
    const fields = { ...validFields, name: '  Test  ', dose: '  5mg  ' }
    const payload = buildCareItemPayload(fields, 'cat-1')
    expect(payload.name).toBe('Test')
    expect(payload.dose).toBe('5mg')
  })

  it('nullifies empty optional fields', () => {
    const fields = { ...validFields, dose: '', endDate: '', notes: '  ', dosesTotal: '', dosesRemaining: '', refillThreshold: '' }
    const payload = buildCareItemPayload(fields, 'cat-1')
    expect(payload.dose).toBeNull()
    expect(payload.end_date).toBeNull()
    expect(payload.notes).toBeNull()
    expect(payload.doses_total).toBeNull()
    expect(payload.doses_remaining).toBeNull()
    expect(payload.refill_alert_threshold).toBeNull()
  })

  it('only includes frequency_days for custom frequency', () => {
    const daily = { ...validFields, frequency: 'daily', frequencyDays: '30' }
    expect(buildCareItemPayload(daily, 'cat-1').frequency_days).toBeNull()

    const custom = { ...validFields, frequency: 'custom', frequencyDays: '30' }
    expect(buildCareItemPayload(custom, 'cat-1').frequency_days).toBe(30)
  })

  it('strips schedule and stock fields when frequency is as_needed', () => {
    const prn: CareItemFields = {
      ...validFields,
      frequency: 'as_needed',
      frequencyDays: '30',
      endDate: '2026-12-31',
      dosesTotal: '14',
      dosesRemaining: '5',
      refillThreshold: '2',
    }
    const payload = buildCareItemPayload(prn, 'cat-1')
    expect(payload.frequency).toBe('as_needed')
    expect(payload.frequency_days).toBeNull()
    expect(payload.end_date).toBeNull()
    expect(payload.doses_total).toBeNull()
    expect(payload.doses_remaining).toBeNull()
    expect(payload.refill_alert_threshold).toBeNull()
    // start_date is preserved (defaults to today if blank)
    expect(payload.start_date).toBe('2026-01-15')
    // notes flow through (used as the "give if" trigger)
    expect(payload.notes).toBe('Topical')
  })
})

describe('schedule anchoring (WP1, 2026-07-02)', () => {
  const base: CareItemFields = {
    ...CARE_ITEM_DEFAULTS,
    name: 'SubQ Fluids',
    type: 'subq_fluids',
    dose: '100ml',
    frequency: 'custom',
    frequencyDays: '3',
    reminderTime: '09:00',
    startDate: '2026-01-15',
    endDate: '',
    dosesTotal: '',
    notes: '',
    dosesRemaining: '',
    refillThreshold: '',
    scheduleMode: 'interval',
  }

  it('defaults custom frequency to interval anchoring, others to fixed', () => {
    expect(defaultScheduleMode('custom')).toBe('interval')
    expect(defaultScheduleMode('daily')).toBe('fixed')
    expect(defaultScheduleMode('weekly')).toBe('fixed')
    expect(defaultScheduleMode('monthly')).toBe('fixed')
  })

  it('schedule mode applies to scheduled frequencies only', () => {
    expect(scheduleModeApplies('custom')).toBe(true)
    expect(scheduleModeApplies('daily')).toBe(true)
    expect(scheduleModeApplies('as_needed')).toBe(false)
    expect(scheduleModeApplies('twice_daily')).toBe(false)
  })

  it('builds payload with schedule_mode and first_dose_given', () => {
    const payload = buildCareItemPayload(base, 'cat-1', true)
    expect(payload.schedule_mode).toBe('interval')
    expect(payload.first_dose_given).toBe(true)

    const without = buildCareItemPayload(base, 'cat-1')
    expect(without.first_dose_given).toBeUndefined()
  })

  it('forces fixed mode for as_needed and twice_daily', () => {
    const prn = { ...base, frequency: 'as_needed' }
    expect(buildCareItemPayload(prn, 'cat-1').schedule_mode).toBe('fixed')
    const bid = { ...base, frequency: 'twice_daily' }
    expect(buildCareItemPayload(bid, 'cat-1').schedule_mode).toBe('fixed')
  })

  it('detects past start dates', () => {
    expect(isPastStartDate('2020-01-01')).toBe(true)
    const tomorrow = new Date(Date.now() + 86400000)
    const tomorrowStr = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`
    expect(isPastStartDate(tomorrowStr)).toBe(false)
    expect(isPastStartDate('')).toBe(false)
  })

  it('hydrates scheduleMode from the medication, falling back to frequency default', () => {
    const med = {
      id: 'm1', cat_id: 'c1', user_id: 'u1', name: 'X', type: 'pill', dose: null,
      frequency: 'custom', frequency_days: 3, reminder_time: '09:00',
      start_date: '2026-01-01', end_date: null, doses_total: null, notes: null,
      is_active: 1, doses_remaining: null, refill_alert_threshold: null,
      created_at: '', updated_at: '',
    }
    expect(hydrateFromMedication({ ...med, schedule_mode: 'fixed' as const }).scheduleMode).toBe('fixed')
    expect(hydrateFromMedication(med).scheduleMode).toBe('interval')
  })
})

// ---------------------------------------------------------------------------
// PRD-care-schedules: calendar-monthly, tapers, persistent reminders
// ---------------------------------------------------------------------------

import {
  changeStartDate, changeFrequency, describeCareItemSchedule, stepsFromFields, taperEndFromFields, dayOfMonthOf, EMPTY_STEP,
} from '../lib/careItemForm'

describe('care schedules v2 — form logic', () => {
  const fmt = { time: (t: string) => t, date: (d: string) => d }
  const fields: CareItemFields = { ...CARE_ITEM_DEFAULTS, name: 'Prednisolone', startDate: '2099-03-14', dose: '0.5 ml' }

  it('a new item defaults to monthly on today\'s day, not important, repeating every 6 hours', () => {
    expect(CARE_ITEM_DEFAULTS.frequency).toBe('monthly')
    expect(CARE_ITEM_DEFAULTS.dayOfMonth).toBe(String(new Date().getDate()))
    expect(CARE_ITEM_DEFAULTS.important).toBe(false)
    expect(CARE_ITEM_DEFAULTS.repeatHours).toBe('6')
    expect(validateCareItem({ ...CARE_ITEM_DEFAULTS, name: 'Revolution' })).toBeNull()
  })

  it('choosing monthly fills in the start date\'s day; choosing a taper starts one step with the typed amount', () => {
    const monthly = changeFrequency({ ...fields, frequency: 'daily', dayOfMonth: '' }, 'monthly')
    expect(monthly.dayOfMonth).toBe('14')
    expect(dayOfMonthOf('2026-01-01')).toBe('1')

    const taper = changeFrequency(fields, 'taper')
    expect(taper.steps).toEqual([{ ...EMPTY_STEP, dose: '0.5 ml' }])
    expect(taper.scheduleMode).toBe('fixed')
    // Switching away and back keeps the steps the user built
    const back = changeFrequency(changeFrequency({ ...taper, steps: [{ dose: '1', everyHours: '12', days: '4' }] }, 'daily'), 'taper')
    expect(back.steps).toEqual([{ dose: '1', everyHours: '12', days: '4' }])
    expect(changeFrequency(fields, 'custom').scheduleMode).toBe('interval')
  })

  it('the monthly day follows the start date until the user picks a different day', () => {
    const start = { ...fields, frequency: 'monthly', startDate: '2099-03-14', dayOfMonth: '14' }
    expect(changeStartDate(start, '2099-04-01').dayOfMonth).toBe('1')
    // Chosen separately: starting March 14 but dosing on the 1st
    expect(changeStartDate({ ...start, dayOfMonth: '1' }, '2099-03-20').dayOfMonth).toBe('1')
    expect(changeStartDate(start, '2099-04-01').startDate).toBe('2099-04-01')
    expect(changeStartDate({ ...start, dayOfMonth: '' }, '2099-05-09').dayOfMonth).toBe('9')
  })

  it('monthly is pinned to its day — no "after a dose is given" choice', () => {
    expect(scheduleModeApplies('monthly')).toBe(false)
    expect(scheduleModeApplies('taper')).toBe(false)
    expect(scheduleModeApplies('custom')).toBe(true)
    expect(scheduleModeApplies('daily')).toBe(true)
    const payload = buildCareItemPayload({ ...fields, frequency: 'monthly', dayOfMonth: '1', scheduleMode: 'interval' }, 'cat-1')
    expect(payload.schedule_mode).toBe('fixed')
    expect(payload.day_of_month).toBe(1)
    expect(buildCareItemPayload({ ...fields, frequency: 'daily', dayOfMonth: '1' }, 'cat-1').day_of_month).toBeNull()
  })

  it('builds a taper payload: steps carry the amounts, the server derives the end', () => {
    const taper: CareItemFields = {
      ...fields, frequency: 'taper', endDate: '2099-12-31',
      steps: [{ dose: ' 0.5 ml ', everyHours: '12', days: '4' }, { dose: '0.5 ml', everyHours: '24', days: '4' }],
    }
    const payload = buildCareItemPayload(taper, 'cat-1')
    expect(payload.schedule_steps).toEqual([
      { dose: '0.5 ml', every_hours: 12, days: 4 }, { dose: '0.5 ml', every_hours: 24, days: 4 },
    ])
    expect(payload.dose).toBeNull()
    expect(payload.end_date).toBeNull()
    expect(payload.frequency_days).toBeNull()
    expect(buildCareItemPayload({ ...taper, frequency: 'daily' }, 'cat-1').schedule_steps).toBeNull()
    expect(taperEndFromFields(taper)).toBe('2099-03-21')
    expect(taperEndFromFields({ ...taper, steps: [] })).toBe('')
  })

  it('validates what the chosen schedule needs, and nothing else', () => {
    expect(validateCareItem({ ...fields, frequency: 'monthly', dayOfMonth: '' })).toMatch(/day of the month/)
    expect(validateCareItem({ ...fields, frequency: 'monthly', dayOfMonth: '32' })).toMatch(/day of the month/)
    expect(validateCareItem({ ...fields, frequency: 'custom', frequencyDays: '' })).toMatch(/days between doses/)
    expect(validateCareItem({ ...fields, frequency: 'taper', steps: [] })).toMatch(/at least one step/)
    expect(validateCareItem({ ...fields, frequency: 'taper', steps: [{ dose: '1', everyHours: '24', days: '' }] })).toMatch(/Step 1: enter how many days/)
    expect(validateCareItem({ ...fields, frequency: 'taper', steps: [{ dose: '1', everyHours: '24', days: '2.5' }] })).toMatch(/how many days/)
    expect(validateCareItem({ ...fields, frequency: 'taper', steps: [{ dose: '1', everyHours: '24', days: '3' }] })).toBeNull()
    // Fields of an unselected schedule don't block saving
    expect(validateCareItem({ ...fields, frequency: 'daily', dayOfMonth: '', frequencyDays: '', steps: [] })).toBeNull()
    expect(validateCareItem({ ...fields, frequency: 'as_needed', startDate: '' })).toBeNull()
    expect(stepsFromFields([{ dose: 'x', everyHours: '12', days: 'abc' }])[0]!.days).toBeNaN()
  })

  it('carries importance and the repeat interval', () => {
    const p = buildCareItemPayload({ ...fields, frequency: 'daily', important: true, repeatHours: '4' }, 'cat-1')
    expect([p.important, p.repeat_hours]).toEqual([true, 4])
    expect(buildCareItemPayload({ ...fields, frequency: 'daily', repeatHours: '99' }, 'cat-1').repeat_hours).toBe(6)
    expect(buildCareItemPayload({ ...fields, frequency: 'as_needed', important: true }, 'cat-1').important).toBe(false)
    expect(validateCareItem({ ...fields, frequency: 'daily', important: true, repeatHours: '0' })).toMatch(/1–24 hours/)
    expect(validateCareItem({ ...fields, frequency: 'daily', important: false, repeatHours: '0' })).toBeNull()
  })

  it('hydrates the new fields; a legacy monthly item opens on its start day', () => {
    const steps = [{ dose: '0.27 ml', every_hours: 24, days: 7 }]
    const taper = hydrateFromMedication({
      ...mockMedication, frequency: 'taper', frequency_days: null, schedule_steps: JSON.stringify(steps),
      important: 1, repeat_hours: 3,
    })
    expect(taper.steps).toEqual([{ dose: '0.27 ml', everyHours: '24', days: '7' }])
    expect([taper.important, taper.repeatHours]).toEqual([true, '3'])

    expect(hydrateFromMedication({ ...mockMedication, frequency: 'monthly', day_of_month: 1 }).dayOfMonth).toBe('1')
    expect(hydrateFromMedication({ ...mockMedication, frequency: 'monthly' }).dayOfMonth).toBe('15') // start_date 2026-01-15
    const plain = hydrateFromMedication(mockMedication)
    expect([plain.dayOfMonth, plain.steps, plain.important, plain.repeatHours]).toEqual(['', [], false, '6'])
  })

  it('a preset applies its schedule completely', () => {
    const applied = applyPresetToFields({ ...fields, frequency: 'daily', dayOfMonth: '' }, {
      name: 'Revolution', type: 'flea', frequency: 'monthly', category: 'Prevention',
    })
    expect([applied.frequency, applied.dayOfMonth, applied.scheduleMode]).toEqual(['monthly', '14', 'fixed'])
    expect(validateCareItem(applied)).toBeNull()
  })

  it('summarises the schedule in a sentence', () => {
    expect(describeCareItemSchedule({ ...fields, frequency: 'monthly', dayOfMonth: '1' }, fmt))
      .toBe('On the 1st of every month at 09:00. Starts 2099-03-14.')
    expect(describeCareItemSchedule({ ...fields, frequency: 'daily', startDate: '2020-01-01', endDate: '2020-02-01' }, fmt))
      .toBe('Every day at 09:00. Stops after 2020-02-01.')
    expect(describeCareItemSchedule({ ...fields, frequency: 'taper', steps: [{ dose: '0.5 ml', everyHours: '12', days: '4' }] }, fmt))
      .toBe('0.5 ml every 12 hours for 4 days. 8 doses over 4 days, first at 09:00 on 2099-03-14, last on 2099-03-17.')
    expect(describeCareItemSchedule({ ...fields, frequency: 'taper', steps: [] }, fmt)).toBe('')
  })
})
