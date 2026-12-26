import { describe, it, expect } from 'vitest'
import {
  scheduleOccurrences, taperOccurrences, taperEndDate, taperTotalDoses, taperTotalDays, stepDoseCount,
  validateSteps, parseSteps, describeSchedule, describeStep, ordinal, daysInMonth, addDays,
  supportsIntervalMode, isCalendarMonthly, frequencyToDays,
  type ScheduleSpec, type TaperStep,
} from '../lib/schedule'

const base: ScheduleSpec = {
  frequency: 'daily', frequency_days: null, reminder_time: '09:00', start_date: '2026-12-26', end_date: null,
}
const fmt = {
  time: (t: string) => { const h = parseInt(t.slice(0, 2), 10); return `${h % 12 || 12}${t.slice(3) === '00' ? '' : ':' + t.slice(3)} ${h < 12 ? 'AM' : 'PM'}` },
  date: (d: string) => d,
}
const dates = (spec: ScheduleSpec, end: string, start: string | null = null) =>
  scheduleOccurrences(spec, end, start).map(o => o.date)

describe('date helpers', () => {
  it('counts days in a month, leap years included', () => {
    expect(daysInMonth(2027, 2)).toBe(28)
    expect(daysInMonth(2028, 2)).toBe(29)
    expect(daysInMonth(2027, 4)).toBe(30)
    expect(daysInMonth(2027, 12)).toBe(31)
  })
  it('adds days across month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28')
  })
  it('ordinals', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 31].map(ordinal))
      .toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '31st'])
  })
})

describe('scheduleOccurrences — existing frequencies', () => {
  it('daily, weekly and every-N-days step from the start date', () => {
    expect(dates(base, '2026-12-28')).toEqual(['2026-12-26', '2026-12-27', '2026-12-28'])
    expect(dates({ ...base, frequency: 'weekly' }, '2027-01-10')).toEqual(['2026-12-26', '2027-01-02', '2027-01-09'])
    expect(dates({ ...base, frequency: 'custom', frequency_days: 3 }, '2027-01-02')).toEqual(['2026-12-26', '2026-12-29', '2027-01-01'])
  })
  it('twice daily is the reminder time and twelve hours on, each day', () => {
    expect(scheduleOccurrences({ ...base, frequency: 'twice_daily' }, '2026-12-26')).toEqual([
      { date: '2026-12-26', time: '09:00', dose: null }, { date: '2026-12-26', time: '21:00', dose: null },
    ])
  })
  it('as needed has no occurrences', () => {
    expect(scheduleOccurrences({ ...base, frequency: 'as_needed' }, '2027-12-31')).toEqual([])
  })
  it('stops at the end date and skips dates before the window', () => {
    expect(dates({ ...base, end_date: '2026-12-27' }, '2027-12-31')).toEqual(['2026-12-26', '2026-12-27'])
    expect(dates(base, '2026-12-30', '2026-12-29')).toEqual(['2026-12-29', '2026-12-30'])
  })
  it('monthly without a day keeps the legacy 30-day interval', () => {
    expect(dates({ ...base, frequency: 'monthly' }, '2027-03-01')).toEqual(['2026-12-26', '2027-01-25', '2027-02-24'])
  })
})

describe('scheduleOccurrences — calendar-monthly', () => {
  const monthly = (day: number, start = '2026-12-26'): ScheduleSpec =>
    ({ ...base, frequency: 'monthly', day_of_month: day, start_date: start })

  it('falls on the same day every month — the 1st stays the 1st', () => {
    expect(dates(monthly(1), '2027-04-15')).toEqual(['2027-01-01', '2027-02-01', '2027-03-01', '2027-04-01'])
  })
  it('includes the start month when the day has not passed yet', () => {
    expect(dates(monthly(28), '2027-01-31')).toEqual(['2026-12-28', '2027-01-28'])
    expect(dates(monthly(26), '2027-01-31')).toEqual(['2026-12-26', '2027-01-26'])
  })
  it('uses the last day of a shorter month', () => {
    expect(dates(monthly(31, '2027-01-01'), '2027-05-31'))
      .toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31'])
    expect(dates(monthly(30, '2028-02-01'), '2028-03-31')).toEqual(['2028-02-29', '2028-03-30'])
  })
  it('honours the end date and the window start', () => {
    expect(dates({ ...monthly(1), end_date: '2027-02-15' }, '2027-12-31')).toEqual(['2027-01-01', '2027-02-01'])
    expect(dates(monthly(1, '2026-01-01'), '2027-02-15', '2026-12-15')).toEqual(['2027-01-01', '2027-02-01'])
  })
  it('ignores an out-of-range day', () => {
    expect(isCalendarMonthly('monthly', 0)).toBe(false)
    expect(isCalendarMonthly('monthly', 32)).toBe(false)
    expect(isCalendarMonthly('monthly', 15)).toBe(true)
    expect(isCalendarMonthly('daily', 15)).toBe(false)
  })
})

describe('tapers', () => {
  // The owner's two examples
  const q12then24: TaperStep[] = [{ dose: '0.5 ml', every_hours: 12, days: 4 }, { dose: '0.5 ml', every_hours: 24, days: 4 }]
  const stepDown: TaperStep[] = [{ dose: '0.27 ml', every_hours: 24, days: 7 }, { dose: '0.12 ml', every_hours: 24, days: 10 }]

  it('0.5 ml every 12 h for 4 days, then every 24 h for 4 days', () => {
    const occ = taperOccurrences('2026-12-26', '09:00', q12then24)
    expect(occ).toHaveLength(12)
    expect(occ.slice(0, 3).map(o => `${o.date} ${o.time}`)).toEqual(['2026-12-26 09:00', '2026-12-26 21:00', '2026-12-27 09:00'])
    expect(`${occ[7]!.date} ${occ[7]!.time}`).toBe('2026-12-29 21:00') // last twice-a-day dose
    expect(occ.slice(8).map(o => `${o.date} ${o.time}`))
      .toEqual(['2026-12-30 09:00', '2026-12-31 09:00', '2027-01-01 09:00', '2027-01-02 09:00'])
    expect(taperEndDate('2026-12-26', '09:00', q12then24)).toBe('2027-01-02')
    expect([taperTotalDoses(q12then24), taperTotalDays(q12then24)]).toEqual([12, 8])
  })

  it('0.27 ml daily for 7 days, then 0.12 ml daily for 10 days', () => {
    const occ = taperOccurrences('2026-12-26', '08:00', stepDown)
    expect(occ.map(o => o.dose)).toEqual([...Array(7).fill('0.27 ml'), ...Array(10).fill('0.12 ml')])
    expect(occ[7]).toEqual({ date: '2027-01-02', time: '08:00', dose: '0.12 ml' })
    expect(taperEndDate('2026-12-26', '08:00', stepDown)).toBe('2027-01-11')
  })

  it('an evening start rolls into the next morning', () => {
    const occ = taperOccurrences('2026-12-31', '20:00', [{ dose: '1', every_hours: 12, days: 1 }])
    expect(occ.map(o => `${o.date} ${o.time}`)).toEqual(['2026-12-31 20:00', '2027-01-01 08:00'])
  })

  it('counts doses for intervals longer than a day', () => {
    expect(stepDoseCount({ dose: '1', every_hours: 48, days: 7 })).toBe(4)  // days 1, 3, 5, 7
    expect(stepDoseCount({ dose: '1', every_hours: 168, days: 14 })).toBe(2)
    expect(stepDoseCount({ dose: '1', every_hours: 8, days: 2 })).toBe(6)
  })

  it('scheduleOccurrences honours the window but not a stale end date', () => {
    const spec: ScheduleSpec = { ...base, frequency: 'taper', steps: stepDown, reminder_time: '08:00', end_date: '2026-12-27' }
    expect(scheduleOccurrences(spec, '2027-12-31')).toHaveLength(17)
    expect(scheduleOccurrences(spec, '2026-12-28')).toHaveLength(3)
    expect(scheduleOccurrences(spec, '2027-12-31', '2027-01-10').map(o => o.date)).toEqual(['2027-01-10', '2027-01-11'])
    expect(scheduleOccurrences({ ...spec, steps: null }, '2027-12-31')).toEqual([])
  })

  it('validates steps', () => {
    expect(validateSteps(q12then24)).toBeNull()
    expect(validateSteps([])).toMatch(/at least one/)
    expect(validateSteps(null)).toMatch(/at least one/)
    expect(validateSteps([{ dose: ' ', every_hours: 12, days: 4 }])).toMatch(/Step 1: enter the amount/)
    expect(validateSteps([q12then24[0], { dose: '1', every_hours: 5, days: 4 }])).toMatch(/Step 2: choose how often/)
    expect(validateSteps([{ dose: '1', every_hours: 24, days: 1.5 }])).toMatch(/how many days/)
    expect(validateSteps([{ dose: '1', every_hours: 24, days: NaN }])).toMatch(/how many days/)
    expect(validateSteps(Array(9).fill(q12then24[0]))).toMatch(/at most 8 steps/)
    expect(validateSteps([{ dose: '1', every_hours: 24, days: 300 }, { dose: '1', every_hours: 24, days: 100 }])).toMatch(/at most 365 days/)
  })

  it('parses stored JSON and rejects junk', () => {
    expect(parseSteps(JSON.stringify(q12then24))).toEqual(q12then24)
    expect(parseSteps([{ dose: ' 1 ml ', every_hours: 24, days: 2, extra: true }])).toEqual([{ dose: '1 ml', every_hours: 24, days: 2 }])
    expect(parseSteps('not json')).toBeNull()
    expect(parseSteps(null)).toBeNull()
    expect(parseSteps('[]')).toBeNull()
  })
})

describe('supportsIntervalMode', () => {
  it('is for plain interval schedules only', () => {
    expect(supportsIntervalMode('custom')).toBe(true)
    expect(supportsIntervalMode('daily')).toBe(true)
    expect(supportsIntervalMode('monthly')).toBe(true)        // legacy 30-day interval
    expect(supportsIntervalMode('monthly', 1)).toBe(false)    // pinned to its day
    expect(supportsIntervalMode('taper')).toBe(false)
    expect(supportsIntervalMode('twice_daily')).toBe(false)
    expect(supportsIntervalMode('as_needed')).toBe(false)
  })
  it('frequencyToDays treats a taper as daily for windows and expiry', () => {
    expect(frequencyToDays('taper', null)).toBe(1)
    expect(frequencyToDays('custom', 84)).toBe(84)
  })
})

describe('describeSchedule', () => {
  const d = (spec: Partial<ScheduleSpec>) => describeSchedule({ ...base, ...spec }, fmt)
  it('says when doses fall, in plain words', () => {
    expect(d({})).toBe('Every day at 9 AM.')
    expect(d({ frequency: 'twice_daily' })).toBe('Twice a day, at 9 AM and 9 PM.')
    expect(d({ frequency: 'weekly' })).toBe('Every Saturday at 9 AM.') // 2026-12-26 is a Saturday
    expect(d({ frequency: 'monthly', day_of_month: 1 })).toBe('On the 1st of every month at 9 AM.')
    expect(d({ frequency: 'monthly', day_of_month: 31 })).toBe('On the 31st of every month (the last day in shorter months) at 9 AM.')
    expect(d({ frequency: 'monthly' })).toBe('Every 30 days at 9 AM.')
    expect(d({ frequency: 'custom', frequency_days: 3 })).toBe('Every 3 days at 9 AM.')
    expect(d({ frequency: 'custom', frequency_days: 84 })).toBe('Every 12 weeks at 9 AM.')
    expect(d({ frequency: 'custom', frequency_days: 365 })).toBe('Once a year at 9 AM.')
    expect(d({ frequency: 'as_needed' })).toMatch(/No schedule/)
  })
  it('describes a taper step by step, with its length and last day', () => {
    const steps: TaperStep[] = [{ dose: '0.5 ml', every_hours: 12, days: 4 }, { dose: '0.5 ml', every_hours: 24, days: 4 }]
    expect(describeStep(steps[0]!)).toBe('0.5 ml every 12 hours for 4 days')
    expect(d({ frequency: 'taper', steps })).toBe(
      '0.5 ml every 12 hours for 4 days, then 0.5 ml once a day for 4 days. '
      + '12 doses over 8 days, first at 9 AM on 2026-12-26, last on 2027-01-02.',
    )
    expect(describeStep({ dose: '1 tab', every_hours: 48, days: 1 })).toBe('1 tab every other day for 1 day')
  })
  it('says nothing while the schedule is incomplete', () => {
    expect(d({ frequency: 'taper', steps: [] })).toBe('')
    expect(d({ frequency: 'taper', steps: [{ dose: '', every_hours: 24, days: 3 }] })).toBe('')
    expect(d({ frequency: 'custom', frequency_days: null })).toBe('')
  })
})
