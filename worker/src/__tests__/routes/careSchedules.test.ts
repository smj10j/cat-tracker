import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import { env, SELF, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test'
import { applySchema, clearDb, seedUser, seedSession, authedHeaders } from '../helpers'

// PRD-care-schedules: calendar-monthly, tapers, the dose reconcile that keeps a
// schedule from being due twice, and persistent reminders for important items.

import { sendExpoPushNotifications } from '../../lib/push'
vi.mock('../../lib/push', () => ({
  sendExpoPushNotifications: vi.fn(async () => []),
  getStaleTokens: vi.fn(() => []),
}))
import worker from '../../index'

const HOUR = 3600_000
const json = (session: string) => ({ ...authedHeaders(session), 'Content-Type': 'application/json' })
const sqlTime = (ms: number) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19)
const today = () => new Date().toISOString().slice(0, 10)

interface Med {
  id: string; frequency: string; dose: string | null; end_date: string | null; schedule_mode: string
  day_of_month: number | null; schedule_steps: string | null; important: number; repeat_hours: number
}
interface DoseRow { id: string; due_at: string; dose_amount: string | null; administered_at: string | null }

async function setup(timezone: string | null = 'UTC'): Promise<{ session: string; userId: string; catId: string }> {
  const user = await seedUser()
  if (timezone) await env.DB.prepare('UPDATE users SET timezone = ? WHERE id = ?').bind(timezone, user.id).run()
  const session = await seedSession(user.id)
  const res = await SELF.fetch('http://localhost/api/cats', {
    method: 'POST', headers: json(session), body: JSON.stringify({ name: 'Mirage', birthdate: '2020-01-01' }),
  })
  return { session, userId: user.id, catId: (await res.json() as { id: string }).id }
}

const createMed = (session: string, body: Record<string, unknown>) =>
  SELF.fetch('http://localhost/api/medications', { method: 'POST', headers: json(session), body: JSON.stringify(body) })

const putMed = (session: string, id: string, body: Record<string, unknown>) =>
  SELF.fetch(`http://localhost/api/medications/${id}`, { method: 'PUT', headers: json(session), body: JSON.stringify(body) })

const dosesOf = async (medId: string) =>
  (await env.DB.prepare('SELECT id, due_at, dose_amount, administered_at FROM medication_doses WHERE medication_id = ? ORDER BY due_at')
    .bind(medId).all<DoseRow>()).results

async function runCron(): Promise<void> {
  const ctx = createExecutionContext()
  await worker.scheduled({ scheduledTime: Date.now(), cron: '0 * * * *', noRetry() {} } as unknown as ScheduledController, env, ctx)
  await waitOnExecutionContext(ctx)
}

const pushes = () =>
  vi.mocked(sendExpoPushNotifications).mock.calls.flatMap(c => c[0] as Array<{ title: string; body: string; categoryId?: string; data?: { doseIds?: string[] } }>)

beforeAll(async () => { await applySchema() })
beforeEach(async () => {
  await clearDb()
  vi.mocked(sendExpoPushNotifications).mockClear()
})

// ---------------------------------------------------------------------------

describe('Calendar-monthly (day_of_month)', () => {
  it('puts every dose on the chosen day of the month', async () => {
    const { session, catId } = await setup()
    const res = await createMed(session, {
      cat_id: catId, name: 'Revolution', frequency: 'monthly', day_of_month: 1,
      reminder_time: '09:00', start_date: today(), schedule_mode: 'interval',
    })
    expect(res.status).toBe(201)
    const med = await res.json() as Med
    expect(med.day_of_month).toBe(1)
    expect(med.schedule_mode).toBe('fixed') // a calendar day can't "restart the interval"

    const doses = await dosesOf(med.id)
    expect(doses.length).toBeGreaterThanOrEqual(2)
    for (const d of doses) expect(d.due_at.slice(8)).toBe('01 09:00:00')
    // Consecutive months, none skipped
    const months = doses.map(d => parseInt(d.due_at.slice(0, 4), 10) * 12 + parseInt(d.due_at.slice(5, 7), 10))
    for (let i = 1; i < months.length; i++) expect(months[i]! - months[i - 1]!).toBe(1)
  })

  it('uses the last day of a shorter month for day 31', async () => {
    const { session, catId } = await setup()
    const med = await (await createMed(session, {
      cat_id: catId, name: 'Heartgard', frequency: 'monthly', day_of_month: 31, start_date: today(),
    })).json() as Med
    for (const d of await dosesOf(med.id)) {
      const [y, m, day] = [d.due_at.slice(0, 4), d.due_at.slice(5, 7), d.due_at.slice(8, 10)].map(n => parseInt(n, 10))
      expect(day).toBe(new Date(Date.UTC(y!, m!, 0)).getUTCDate())
    }
  })

  it('keeps the 30-day interval for a monthly item saved without a day (older app builds)', async () => {
    const { session, catId } = await setup()
    const med = await (await createMed(session, {
      cat_id: catId, name: 'Old monthly', frequency: 'monthly', start_date: today(),
    })).json() as Med
    expect(med.day_of_month).toBeNull()
    const doses = await dosesOf(med.id)
    const gap = (Date.parse(doses[1]!.due_at.replace(' ', 'T') + 'Z') - Date.parse(doses[0]!.due_at.replace(' ', 'T') + 'Z')) / 86400000
    expect(gap).toBe(30)
  })

  it('rejects a day that is not 1–31', async () => {
    const { session, catId } = await setup()
    for (const day of [0, 32, 1.5, '1']) {
      const res = await createMed(session, { cat_id: catId, name: 'X', frequency: 'monthly', day_of_month: day, start_date: today() })
      expect(res.status, String(day)).toBe(400)
    }
  })

  it('moving the day moves the pending doses and leaves given ones', async () => {
    const { session, catId } = await setup()
    const med = await (await createMed(session, {
      cat_id: catId, name: 'Revolution', frequency: 'monthly', day_of_month: 15, start_date: today(),
    })).json() as Med
    const before = await dosesOf(med.id)
    const given = before[before.length - 1]!
    await env.DB.prepare('UPDATE medication_doses SET administered_at = due_at WHERE id = ?').bind(given.id).run()

    expect((await putMed(session, med.id, { day_of_month: 1 })).status).toBe(200)
    const after = await dosesOf(med.id)
    expect(after.find(d => d.id === given.id)?.administered_at).not.toBeNull()
    for (const d of after.filter(x => x.administered_at === null)) expect(d.due_at.slice(8, 10)).toBe('01')
  })
})

// ---------------------------------------------------------------------------

describe('Tapers (schedule_steps)', () => {
  const steps = [
    { dose: '0.5 ml', every_hours: 12, days: 4 },
    { dose: '0.5 ml', every_hours: 24, days: 4 },
  ]

  it('lays out each step back to back with its own amount', async () => {
    const { session, catId } = await setup()
    const start = today()
    const res = await createMed(session, {
      cat_id: catId, name: 'Prednisolone', type: 'pill', frequency: 'taper', dose: 'ignored',
      schedule_steps: steps, reminder_time: '09:00', start_date: start, schedule_mode: 'interval',
    })
    expect(res.status).toBe(201)
    const med = await res.json() as Med
    expect(med.dose).toBeNull()
    expect(med.schedule_mode).toBe('fixed')
    expect(JSON.parse(med.schedule_steps!)).toEqual(steps)

    const doses = await dosesOf(med.id)
    expect(doses).toHaveLength(8 + 4)
    const startMs = Date.parse(`${start}T09:00:00Z`)
    // Step 1: every 12 h for 4 days
    doses.slice(0, 8).forEach((d, i) => expect(d.due_at).toBe(sqlTime(startMs + i * 12 * HOUR)))
    // Step 2 begins when step 1's four days are up: every 24 h for 4 days
    doses.slice(8).forEach((d, i) => expect(d.due_at).toBe(sqlTime(startMs + 4 * 24 * HOUR + i * 24 * HOUR)))
    expect(doses.every(d => d.dose_amount === '0.5 ml')).toBe(true)
    // The course ends with its last dose
    expect(med.end_date).toBe(sqlTime(startMs + 7 * 24 * HOUR).slice(0, 10))
  })

  it('a second example: 0.27 ml daily for 7 days, then 0.12 ml daily for 10', async () => {
    const { session, catId } = await setup()
    const med = await (await createMed(session, {
      cat_id: catId, name: 'Prednisolone', frequency: 'taper', start_date: today(), reminder_time: '08:00',
      schedule_steps: [{ dose: '0.27 ml', every_hours: 24, days: 7 }, { dose: '0.12 ml', every_hours: 24, days: 10 }],
    })).json() as Med
    const doses = await dosesOf(med.id)
    expect(doses.map(d => d.dose_amount)).toEqual([...Array(7).fill('0.27 ml'), ...Array(10).fill('0.12 ml')])
  })

  it('shows each dose with its own amount in the inbox and the care list', async () => {
    const { session, catId } = await setup()
    await createMed(session, {
      cat_id: catId, name: 'Prednisolone', frequency: 'taper', start_date: today(), reminder_time: '00:00',
      schedule_steps: [{ dose: '0.27 ml', every_hours: 24, days: 1 }, { dose: '0.12 ml', every_hours: 24, days: 2 }],
    })
    const inbox = await (await SELF.fetch('http://localhost/api/notifications', { headers: authedHeaders(session) })).json() as {
      overdue: { dose: string | null }[]; due_today: { dose: string | null }[]; upcoming: { dose: string | null }[]
    }
    const amounts = [...inbox.overdue, ...inbox.due_today, ...inbox.upcoming].map(d => d.dose)
    expect(amounts).toEqual(['0.27 ml', '0.12 ml', '0.12 ml'])

    const list = await (await SELF.fetch(`http://localhost/api/medications?cat_id=${catId}`, { headers: authedHeaders(session) })).json() as { next_dose: string | null }[]
    expect(list[0]!.next_dose).toBe('0.27 ml')
  })

  it('rejects steps that are missing or malformed', async () => {
    const { session, catId } = await setup()
    const bad: unknown[] = [
      undefined, [], 'nope',
      [{ dose: '', every_hours: 12, days: 4 }],
      [{ dose: '1 ml', every_hours: 5, days: 4 }],
      [{ dose: '1 ml', every_hours: 12, days: 0 }],
      [{ dose: '1 ml', every_hours: 24, days: 366 }],
      Array(9).fill({ dose: '1 ml', every_hours: 24, days: 1 }),
    ]
    for (const schedule_steps of bad) {
      const res = await createMed(session, { cat_id: catId, name: 'X', frequency: 'taper', start_date: today(), schedule_steps })
      expect(res.status, JSON.stringify(schedule_steps)).toBe(400)
    }
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM medications').first<{ n: number }>())!.n).toBe(0)
  })

  it('editing the steps re-lays the pending doses and keeps what was given', async () => {
    const { session, catId } = await setup()
    const med = await (await createMed(session, {
      cat_id: catId, name: 'Prednisolone', frequency: 'taper', start_date: today(), reminder_time: '23:00',
      schedule_steps: steps,
    })).json() as Med
    const first = (await dosesOf(med.id))[0]!
    await env.DB.prepare('UPDATE medication_doses SET administered_at = due_at WHERE id = ?').bind(first.id).run()

    const res = await putMed(session, med.id, { schedule_steps: [{ dose: '0.25 ml', every_hours: 24, days: 3 }] })
    expect(res.status).toBe(200)
    const after = await dosesOf(med.id)
    expect(after).toHaveLength(3)
    expect(after[0]!.id).toBe(first.id)
    expect(after[0]!.administered_at).not.toBeNull()
    expect(after.slice(1).every(d => d.dose_amount === '0.25 ml')).toBe(true)
  })

  it('an edit from an older app build keeps the steps, day and importance it does not know about', async () => {
    const { session, catId } = await setup()
    const taper = await (await createMed(session, {
      cat_id: catId, name: 'Prednisolone', frequency: 'taper', start_date: today(), schedule_steps: steps,
      important: true, repeat_hours: 4,
    })).json() as Med
    const monthly = await (await createMed(session, {
      cat_id: catId, name: 'Revolution', frequency: 'monthly', day_of_month: 1, start_date: today(),
    })).json() as Med

    // What v1.0.6 sends: no day_of_month, schedule_steps, important or repeat_hours
    const old = { name: 'Renamed', type: 'pill', dose: null, frequency_days: null, reminder_time: '09:00', notes: null, schedule_mode: 'fixed' }
    const t = await (await putMed(session, taper.id, { ...old, frequency: 'taper', start_date: today() })).json() as Med
    expect(JSON.parse(t.schedule_steps!)).toEqual(steps)
    expect([t.important, t.repeat_hours]).toEqual([1, 4])
    expect(await dosesOf(taper.id)).toHaveLength(12)

    const m = await (await putMed(session, monthly.id, { ...old, frequency: 'monthly', start_date: today() })).json() as Med
    expect(m.day_of_month).toBe(1)
  })
})

// ---------------------------------------------------------------------------

describe('One dose per slot (the 9 AM + 10 AM duplicate)', () => {
  /** Pending doses per local calendar day, for a once-a-day-or-rarer item. */
  async function pendingPerDay(medId: string, tz: string): Promise<Map<string, number>> {
    const rows = (await dosesOf(medId)).filter(d => d.administered_at === null)
    const perDay = new Map<string, number>()
    for (const r of rows) {
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
        .format(new Date(r.due_at.replace(' ', 'T') + 'Z'))
      perDay.set(day, (perDay.get(day) ?? 0) + 1)
    }
    return perDay
  }

  const setTz = (session: string, timezone: string) =>
    SELF.fetch('http://localhost/api/auth/me', { method: 'PUT', headers: json(session), body: JSON.stringify({ timezone }) })

  it('a trip to another timezone and back never leaves two doses for one day', async () => {
    const { session, catId } = await setup('America/Chicago')
    const med = await (await createMed(session, {
      cat_id: catId, name: 'Weight', frequency: 'weekly', reminder_time: '09:00', start_date: today(),
    })).json() as Med

    // The owner's device reports Mountain time; the hourly cron runs while away…
    expect((await setTz(session, 'America/Denver')).status).toBe(200)
    await runCron()
    for (const n of (await pendingPerDay(med.id, 'America/Denver')).values()) expect(n).toBe(1)

    // …and again after coming home.
    expect((await setTz(session, 'America/Chicago')).status).toBe(200)
    await runCron()
    const perDay = await pendingPerDay(med.id, 'America/Chicago')
    expect(perDay.size).toBeGreaterThan(5)
    for (const n of perDay.values()) expect(n).toBe(1)

    // Every pending future dose is at 9 AM Central
    const future = (await dosesOf(med.id)).filter(d => d.due_at > sqlTime(Date.now()))
    for (const d of future) {
      const hour = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: '2-digit', hourCycle: 'h23' })
        .format(new Date(d.due_at.replace(' ', 'T') + 'Z'))
      expect(hour).toBe('09')
    }
  })

  it('the cron removes pending doses that are off the schedule, and nothing else', async () => {
    const { session, catId } = await setup('UTC')
    const med = await (await createMed(session, {
      cat_id: catId, name: 'Weight', frequency: 'weekly', reminder_time: '09:00', start_date: today(),
    })).json() as Med
    const onSchedule = (await dosesOf(med.id)).filter(d => d.due_at > sqlTime(Date.now()))
    const slot = onSchedule[2]!.due_at
    const offByAnHour = sqlTime(Date.parse(slot.replace(' ', 'T') + 'Z') + HOUR)
    const insert = (id: string, dueAt: string, extra = '') => env.DB.prepare(
      `INSERT INTO medication_doses (id, medication_id, due_at${extra ? ', ' + extra.split('=')[0] : ''}) VALUES (?, ?, ?${extra ? ', ' + extra.split('=')[1] : ''})`
    ).bind(id, med.id, dueAt).run()
    await insert('stray', offByAnHour)
    await insert('stray-given', sqlTime(Date.parse(offByAnHour.replace(' ', 'T') + 'Z') + 7 * 24 * HOUR), "administered_at='2026-01-01 00:00:00'")
    await insert('stray-skipped', sqlTime(Date.parse(offByAnHour.replace(' ', 'T') + 'Z') + 14 * 24 * HOUR), 'skipped=1')
    await insert('stray-past', sqlTime(Date.now() - 30 * 60_000))

    await runCron()
    const ids = new Set((await env.DB.prepare('SELECT id FROM medication_doses WHERE medication_id = ?').bind(med.id).all<{ id: string }>()).results.map(r => r.id))
    expect(ids.has('stray')).toBe(false)
    expect(ids.has('stray-given')).toBe(true)
    expect(ids.has('stray-skipped')).toBe(true)
    expect(ids.has('stray-past')).toBe(true) // already due: resolving it is the owner's call
    for (const d of onSchedule) expect(ids.has(d.id)).toBe(true)
  })

  it('running the cron twice changes nothing', async () => {
    const { session, catId } = await setup('America/Chicago')
    for (const body of [
      { name: 'A', frequency: 'daily' }, { name: 'B', frequency: 'twice_daily' },
      { name: 'C', frequency: 'custom', frequency_days: 3 }, { name: 'D', frequency: 'monthly', day_of_month: 31 },
      { name: 'E', frequency: 'taper', schedule_steps: [{ dose: '1', every_hours: 8, days: 3 }] },
    ]) {
      expect((await createMed(session, { cat_id: catId, start_date: today(), ...body })).status).toBe(201)
    }
    await runCron()
    const snapshot = async () => (await env.DB.prepare('SELECT id, due_at, dose_amount FROM medication_doses ORDER BY id').all()).results
    const first = await snapshot()
    await runCron()
    expect(await snapshot()).toEqual(first)
  })
})

// ---------------------------------------------------------------------------

describe('Persistent reminders (important items)', () => {
  // A dose that came due `dueAgoH` hours ago and was pushed then.
  async function seedDue(opts: {
    important?: number; repeatHours?: number; dueAgoH?: number; pushedAgoH?: number; lastReminderAgoH?: number
    snoozedUntilInH?: number; muted?: boolean; quiet?: boolean; doseAmount?: string
  } = {}): Promise<string> {
    const user = await seedUser()
    await env.DB.prepare("UPDATE users SET timezone = 'UTC' WHERE id = ?").bind(user.id).run()
    await env.DB.prepare("INSERT INTO device_tokens (user_id, token, platform) VALUES (?, 'ExpoTok', 'ios')").bind(user.id).run()
    await env.DB.prepare("INSERT INTO cats (id, name, birthdate, user_id) VALUES ('cat-1', 'Mirage', '2020-01-01', ?)").bind(user.id).run()
    await env.DB.prepare(
      `INSERT INTO medications (id, cat_id, user_id, name, frequency, reminder_time, start_date, important, repeat_hours)
       VALUES ('med-1', 'cat-1', ?, 'Prednisolone', 'as_needed', '09:00', '2026-01-01', ?, ?)`
    ).bind(user.id, opts.important ?? 1, opts.repeatHours ?? 6).run()
    const dueAgo = opts.dueAgoH ?? 7
    await env.DB.prepare(
      `INSERT INTO medication_doses (id, medication_id, due_at, notification_sent_at, last_reminder_at, snoozed_until, dose_amount)
       VALUES ('dose-1', 'med-1', ?, ?, ?, ?, ?)`
    ).bind(
      sqlTime(Date.now() - dueAgo * HOUR),
      sqlTime(Date.now() - (opts.pushedAgoH ?? dueAgo) * HOUR),
      opts.lastReminderAgoH !== undefined ? sqlTime(Date.now() - opts.lastReminderAgoH * HOUR) : null,
      opts.snoozedUntilInH !== undefined ? sqlTime(Date.now() + opts.snoozedUntilInH * HOUR) : null,
      opts.doseAmount ?? null,
    ).run()
    if (opts.muted) await env.DB.prepare("INSERT INTO care_item_mutes (user_id, medication_id) VALUES (?, 'med-1')").bind(user.id).run()
    if (opts.quiet) {
      await env.DB.prepare(
        "INSERT INTO notification_prefs (user_id, quiet_hours_start, quiet_hours_end) VALUES (?, '00:00', '23:59')"
      ).bind(user.id).run()
    }
    return user.id
  }

  const stillDue = () => pushes().filter(m => m.title.startsWith('Still due'))
  const lastReminder = async () =>
    (await env.DB.prepare("SELECT last_reminder_at FROM medication_doses WHERE id = 'dose-1'").first<{ last_reminder_at: string | null }>())!.last_reminder_at

  it('reminds again once the repeat interval has passed, with the mark-given action', async () => {
    await seedDue({ doseAmount: '0.5 ml' })
    await runCron()
    const msgs = stillDue()
    expect(msgs).toHaveLength(1)
    expect(msgs[0]!.title).toBe('Still due: Mirage')
    expect(msgs[0]!.body).toBe("Prednisolone (0.5 ml) hasn't been marked given")
    expect(msgs[0]!.categoryId).toBe('care_dose')
    expect(msgs[0]!.data?.doseIds).toEqual(['dose-1'])
    expect(await lastReminder()).not.toBeNull()
  })

  it('keeps to the interval: not again within it, again after it', async () => {
    await seedDue()
    await runCron()
    await runCron() // the next hourly run
    expect(stillDue()).toHaveLength(1)

    // Six hours later (to the cron's minute)
    await env.DB.prepare("UPDATE medication_doses SET last_reminder_at = ? WHERE id = 'dose-1'")
      .bind(sqlTime(Date.now() - 6 * HOUR + 30_000)).run()
    await runCron()
    expect(stillDue()).toHaveLength(2)
  })

  it('honours the chosen interval', async () => {
    await seedDue({ repeatHours: 12, dueAgoH: 7 })
    await runCron()
    expect(stillDue()).toHaveLength(0)
    await env.DB.prepare("UPDATE medications SET repeat_hours = 1 WHERE id = 'med-1'").run()
    await runCron()
    expect(stillDue()).toHaveLength(1)
  })

  it('does not repeat for an item that is not marked important', async () => {
    await seedDue({ important: 0 })
    await runCron()
    expect(stillDue()).toHaveLength(0)
    expect(await lastReminder()).toBeNull()
  })

  it('stops once the dose is given or skipped', async () => {
    await seedDue()
    await env.DB.prepare("UPDATE medication_doses SET administered_at = datetime('now') WHERE id = 'dose-1'").run()
    await runCron()
    await env.DB.prepare("UPDATE medication_doses SET administered_at = NULL, skipped = 1 WHERE id = 'dose-1'").run()
    await runCron()
    expect(stillDue()).toHaveLength(0)
  })

  it('pauses while snoozed', async () => {
    await seedDue({ snoozedUntilInH: 2 })
    await runCron()
    expect(stillDue()).toHaveLength(0)
  })

  it('is silent for a muted item and waits out quiet hours', async () => {
    await seedDue({ muted: true })
    await runCron()
    expect(stillDue()).toHaveLength(0)

    await clearDb()
    await seedDue({ quiet: true })
    await runCron()
    expect(stillDue()).toHaveLength(0)
    expect(await lastReminder()).toBeNull() // deferred, not dropped
    await env.DB.prepare('DELETE FROM notification_prefs').run()
    await runCron()
    expect(stillDue()).toHaveLength(1)
  })

  it('stops for a dose once a later dose of the same item has come due', async () => {
    await seedDue({ dueAgoH: 30 })
    await env.DB.prepare(
      "INSERT INTO medication_doses (id, medication_id, due_at, notification_sent_at) VALUES ('dose-2', 'med-1', ?, ?)"
    ).bind(sqlTime(Date.now() - 7 * HOUR), sqlTime(Date.now() - 7 * HOUR)).run()
    await runCron()
    const msgs = stillDue()
    expect(msgs).toHaveLength(1)
    expect(msgs[0]!.data?.doseIds).toEqual(['dose-2'])
  })

  it('replaces the single 24-hour follow-up for important items only', async () => {
    await seedDue({ dueAgoH: 30, pushedAgoH: 30, lastReminderAgoH: 1 })
    await runCron()
    expect(pushes().filter(m => /from yesterday/.test(m.body))).toHaveLength(0)

    await clearDb()
    vi.mocked(sendExpoPushNotifications).mockClear()
    await seedDue({ important: 0, dueAgoH: 30, pushedAgoH: 30 })
    await runCron()
    expect(pushes().filter(m => /from yesterday/.test(m.body))).toHaveLength(1)
  })

  it('is set and validated through the API', async () => {
    const { session, catId } = await setup()
    const med = await (await createMed(session, {
      cat_id: catId, name: 'Prednisolone', frequency: 'daily', start_date: today(), important: true, repeat_hours: 4,
    })).json() as Med
    expect([med.important, med.repeat_hours]).toEqual([1, 4])

    const plain = await (await createMed(session, { cat_id: catId, name: 'Weight', frequency: 'weekly', start_date: today() })).json() as Med
    expect([plain.important, plain.repeat_hours]).toEqual([0, 6])

    for (const repeat_hours of [0, 25, 2.5, '6']) {
      expect((await createMed(session, { cat_id: catId, name: 'X', frequency: 'daily', start_date: today(), repeat_hours })).status).toBe(400)
      expect((await putMed(session, med.id, { repeat_hours })).status).toBe(400)
    }
    const off = await (await putMed(session, med.id, { important: false })).json() as Med
    expect([off.important, off.repeat_hours]).toEqual([0, 4])
  })
})
