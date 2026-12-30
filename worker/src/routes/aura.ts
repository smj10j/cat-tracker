import { Hono } from 'hono'
import type { Context, Next } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { AppEnv } from '../types'
import { utcToLocal } from '../../../shared/lib/dates'
import {
  addDays, frequencyToDays, generateDoses, generationWindowStart, reanchors, userLocalToday, windowEnd90,
} from './medications'

// The narrow door for Aura, the owner's private home screen (docs/PRDs/PRD-aura-api.md).
// One token opens these eight paths, for one household, and nothing else; no session opens them.

const HOUR = 3600
const PAST = 36 * HOUR        // feeds and doses this far back are in the day
const AHEAD = 24 * HOUR       // and doses this far ahead
const EARLY = HOUR            // the apps round a time to the hour, so a feed may be a little in the future
const UNDO_FOR = 10 * 60
const KEEP_KEYS = 7 * 24 * HOUR
const MIN_TOKEN = 32
const GRAMS_PER_LB = 453.59237

// Fed: a food entry where something was eaten, which is also what a tap from Aura stores ('All').
// 'fed' is what a tap stored before 2026-12-26; those rows still count.
const IS_FED = `(m.type = 'fed' OR (m.type = 'food' AND m.value > 0))`
// Care items of these types are visits and checks, not something given at home.
const NOT_MEDICINE = `('vaccine', 'exam', 'dental', 'bloodwork', 'surgery')`
// Medicine in the day: active, given at home, and on a schedule. An as-needed item has no schedule,
// but the apps' "log a dose" writes a dose row for it (already given, due when it was given); that row
// is a record, not something due, so it stays out of the day and can't be given here.
const IS_MEDICINE = `(m.is_active = 1 AND m.type NOT IN ${NOT_MEDICINE} AND m.frequency != 'as_needed')`

type Ctx = Context<AppEnv>
type DB = AppEnv['Bindings']['DB']

const seconds = () => Math.floor(Date.now() / 1000)
const iso = (s: number) => new Date(s * 1000).toISOString().replace('.000Z', 'Z')
const sqlTime = (s: number) => new Date(s * 1000).toISOString().replace('T', ' ').slice(0, 19)

const household = (c: Ctx) => (c.env.AURA_HOUSEHOLD_ID ?? '').trim()

async function sameToken(a: string, b: string): Promise<boolean> {
  const digest = (s: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  const [x, y] = await Promise.all([digest(a), digest(b)])
  return crypto.subtle.timingSafeEqual(x, y)
}

async function requireAura(c: Ctx, next: Next) {
  const token = (c.env.AURA_TOKEN ?? '').trim()
  if (token.length < MIN_TOKEN || !household(c)) return c.notFound() // not set up: there is no such door
  const header = c.req.header('Authorization') ?? ''
  if (!header.startsWith('Bearer ') || !(await sameToken(header.slice(7), token))) {
    return c.json({ error: 'Unauthorized' }, 401)
  }
  await next()
  c.header('Cache-Control', 'no-store')
}

// ---------------------------------------------------------------------------
// The day
// ---------------------------------------------------------------------------

/** One plain line of at most `most` characters; a cut one ends in an ellipsis. */
function plain(s: string | null, most: number): string {
  const chars = [...(s ?? '').replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, ' ').replace(/\s+/g, ' ').trim()]
  return chars.length <= most ? chars.join('') : chars.slice(0, most - 1).join('') + '…'
}

type DoseRow = { id: string; cat_id: string; name: string; dose: string | null; due: number }

/** Every answer is the day as it now is. */
async function day(c: Ctx, status: 200 | 409 = 200) {
  const db = c.env.DB
  const hh = household(c)
  const at = new Date().toISOString() // before reading, so an older copy never looks newer
  const now = seconds()

  // The limits on cats and doses are one more than Aura takes: it then refuses the day, rather than show it with one missing.
  const [cats, fed, weights, doses, skipped] = await db.batch([
    db.prepare(
      `SELECT id, name, photo_url FROM cats WHERE household_id = ? AND deceased_at IS NULL ORDER BY created_at, id LIMIT 13`
    ).bind(hh),
    db.prepare(
      `SELECT m.cat_id, unixepoch(m.measured_at) AS at
       FROM cats c JOIN measurements m ON m.cat_id = c.id
       WHERE c.household_id = ? AND c.deceased_at IS NULL AND ${IS_FED}
         AND m.measured_at >= ? AND unixepoch(m.measured_at) BETWEEN ? AND ?
       ORDER BY at DESC LIMIT 500`
    ).bind(hh, iso(now - PAST - 2 * AHEAD).slice(0, 10), now - PAST, now + EARLY),
    db.prepare(
      `SELECT m.cat_id, m.value, m.unit, unixepoch(m.measured_at) AS at
       FROM cats c JOIN measurements m ON m.id = (
         SELECT w.id FROM measurements w
         WHERE w.cat_id = c.id AND w.type = 'weight' AND w.unit IN ('lbs', 'kg')
           AND unixepoch(w.measured_at) BETWEEN 946684800 AND ?
         ORDER BY w.measured_at DESC LIMIT 1)
       WHERE c.household_id = ? AND c.deceased_at IS NULL`
    ).bind(now + EARLY, hh),
    db.prepare(
      `SELECT d.id, m.cat_id, m.name, COALESCE(d.dose_amount, m.dose) AS dose, unixepoch(d.due_at) AS due,
         CASE WHEN d.administered_at IS NOT NULL THEN COALESCE(unixepoch(d.administered_at), unixepoch(d.due_at)) END AS given,
         unixepoch(d.snoozed_until) AS snoozed
       FROM cats c JOIN medications m ON m.cat_id = c.id JOIN medication_doses d ON d.medication_id = m.id
       WHERE c.household_id = ? AND c.deceased_at IS NULL
         AND ${IS_MEDICINE}
         AND d.skipped = 0 AND d.due_at BETWEEN ? AND ?
       ORDER BY d.due_at, d.id LIMIT 101`
    ).bind(hh, sqlTime(now - PAST), sqlTime(now + AHEAD)),
    db.prepare(
      `SELECT d.id, m.cat_id, m.name, COALESCE(d.dose_amount, m.dose) AS dose, unixepoch(d.due_at) AS due
       FROM cats c JOIN medications m ON m.cat_id = c.id JOIN medication_doses d ON d.medication_id = m.id
       WHERE c.household_id = ? AND c.deceased_at IS NULL
         AND ${IS_MEDICINE}
         AND d.skipped = 1 AND d.due_at BETWEEN ? AND ?
       ORDER BY d.due_at, d.id LIMIT 101`
    ).bind(hh, sqlTime(now - PAST), sqlTime(now + AHEAD)),
  ]) as unknown as [
    { results: { id: string; name: string; photo_url: string | null }[] },
    { results: { cat_id: string; at: number }[] },
    { results: { cat_id: string; value: number; unit: string; at: number }[] },
    { results: (DoseRow & { given: number | null; snoozed: number | null })[] },
    { results: DoseRow[] },
  ]

  const line = (x: DoseRow) => ({
    id: x.id,
    name: plain(x.name, 60) || 'Medicine',
    amount: plain(x.dose, 40),
    due: iso(x.due),
  })

  return c.json({
    version: 1,
    at,
    can: ['skip', 'snooze'],
    cats: cats.results.map((cat) => {
      const w = weights.results.find((x) => x.cat_id === cat.id)
      const grams = w ? Math.round(w.value * (w.unit === 'kg' ? 1000 : GRAMS_PER_LB)) : 0
      return {
        id: cat.id,
        name: plain(cat.name, 60) || 'Cat',
        fed: fed.results.filter((x) => x.cat_id === cat.id).slice(0, 40).reverse().map((x) => iso(x.at)),
        weight: w && grams > 0 && grams < 100_000 ? { grams, at: iso(w.at) } : undefined,
        medicine: doses.results.filter((x) => x.cat_id === cat.id).map((x) => ({
          ...line(x),
          given: x.given === null ? '' : iso(x.given),
          snoozed: x.given === null && x.snoozed !== null && x.snoozed > now ? iso(x.snoozed) : undefined,
        })),
        skipped: skipped.results.filter((x) => x.cat_id === cat.id).map(line),
        photo: cat.photo_url ? (/[?&]v=(\d{1,20})$/.exec(cat.photo_url)?.[1] ?? '1') : undefined,
      }
    }),
  }, status)
}

// ---------------------------------------------------------------------------
// Noting something, and taking it back
//
// Each is one transaction that begins by inserting its key. That row can't be inserted twice (the key
// is the primary key), nor when what it stands on isn't so (`ref` would be NULL): then all of it is
// rolled back, and what to answer is read afterwards. So a repeat, or two taps at once, count once.
// Taking back inserts 'undo:<key>', which no key from outside can be.
// ---------------------------------------------------------------------------

type Entry = { what: string; ref: string; at: number; stock: number }

const entry = (db: DB, key: string) =>
  db.prepare('SELECT what, ref, at, stock FROM aura_entries WHERE key = ?').bind(key).first<Entry>()

const text = (v: unknown, shape: RegExp): string | null => (typeof v === 'string' && shape.test(v) ? v : null)
const KEY = /^[A-Za-z0-9_-]{8,64}$/
const ID = /^[A-Za-z0-9_-]{1,64}$/
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,9})?(Z|[+-]\d\d:\d\d)$/

async function input(c: Ctx): Promise<Record<string, unknown>> {
  const body: unknown = await c.req.json().catch(() => null)
  return body !== null && typeof body === 'object' ? body as Record<string, unknown> : {}
}

const bad = (c: Ctx) => c.json({ error: 'Bad request' }, 400)
const gone = (c: Ctx) => c.json({ error: 'Not found' }, 404)

const forgetOldKeys = (db: DB, now: number) =>
  db.prepare('DELETE FROM aura_entries WHERE at < ?').bind(now - KEEP_KEYS)

const hasCat = (c: Ctx, cat: string) =>
  c.env.DB.prepare('SELECT id FROM cats WHERE id = ? AND household_id = ? AND deceased_at IS NULL')
    .bind(cat, household(c)).first()

const aura = new Hono<AppEnv>()
aura.use('*', requireAura)
aura.use('*', bodyLimit({ maxSize: 2048, onError: (c) => c.json({ error: 'Bad request' }, 400) }))

aura.get('/day', (c) => day(c))

// The photo the apps show in a circle. It was cropped to a square when it was saved, so there is no crop to tell.
aura.get('/photo/:cat', async (c) => {
  const cat = text(c.req.param('cat'), ID)
  if (!cat) return gone(c)
  const has = await c.env.DB.prepare(
    'SELECT id FROM cats WHERE id = ? AND household_id = ? AND deceased_at IS NULL AND photo_url IS NOT NULL'
  ).bind(cat, household(c)).first()
  const photo = has && await c.env.PHOTOS.get(`cats/${cat}/photo.jpg`)
  if (!photo) return gone(c)
  return new Response(photo.body, { headers: { 'Content-Type': 'image/jpeg' } })
})

aura.post('/feed', async (c) => {
  const db = c.env.DB
  const body = await input(c)
  const key = text(body.key, KEY)
  const cat = text(body.cat, ID)
  const after = body.after === '' ? 0 : Math.floor(Date.parse(text(body.after, TIME) ?? '') / 1000)
  if (!key || !cat || !Number.isFinite(after)) return bad(c)

  const now = seconds()
  const id = crypto.randomUUID()
  try {
    await db.batch([
      db.prepare(
        `INSERT INTO aura_entries (key, what, at, ref) VALUES (?, 'feed', ?, (
           SELECT ? FROM cats c WHERE c.id = ? AND c.household_id = ? AND c.deceased_at IS NULL
             AND NOT EXISTS (
               SELECT 1 FROM measurements m WHERE m.cat_id = c.id AND ${IS_FED}
                 AND unixepoch(m.measured_at) BETWEEN ? AND ? AND unixepoch(m.measured_at) > ?)))`
      ).bind(key, now, id, cat, household(c), now - PAST, now + EARLY, after),
      db.prepare(
        `INSERT INTO measurements (id, cat_id, type, value, unit, measured_at) VALUES (?, ?, 'food', 3, 'scale', ?)`
      ).bind(id, cat, new Date(now * 1000).toISOString()),
      forgetOldKeys(db, now),
    ])
  } catch (err) {
    if (await entry(db, key)) return day(c)
    if (!(await hasCat(c, cat))) return gone(c)
    if (!isConstraint(err)) throw err
    return day(c, 409)
  }
  return day(c)
})

aura.post('/weight', async (c) => {
  const db = c.env.DB
  const body = await input(c)
  const key = text(body.key, KEY)
  const cat = text(body.cat, ID)
  const grams = body.grams
  if (!key || !cat || typeof grams !== 'number' || !Number.isInteger(grams) || grams < 100 || grams > 20_000) return bad(c)

  // In the unit of the cat's last weight, so that its chart and history stay in one.
  const last = await db.prepare(
    `SELECT unit FROM measurements WHERE cat_id = ? AND type = 'weight' ORDER BY measured_at DESC LIMIT 1`
  ).bind(cat).first<{ unit: string }>()
  const unit = last?.unit === 'kg' ? 'kg' : 'lbs'
  const value = unit === 'kg' ? grams / 1000 : Math.round((grams / GRAMS_PER_LB) * 100) / 100

  const now = seconds()
  const id = crypto.randomUUID()
  try {
    await db.batch([
      db.prepare(
        `INSERT INTO aura_entries (key, what, at, ref) VALUES (?, 'weight', ?, (
           SELECT ? FROM cats WHERE id = ? AND household_id = ? AND deceased_at IS NULL))`
      ).bind(key, now, id, cat, household(c)),
      db.prepare(
        `INSERT INTO measurements (id, cat_id, type, value, unit, measured_at) VALUES (?, ?, 'weight', ?, ?, ?)`
      ).bind(id, cat, value, unit, new Date(now * 1000).toISOString()),
      forgetOldKeys(db, now),
    ])
  } catch (err) {
    if (await entry(db, key)) return day(c)
    if (!(await hasCat(c, cat))) return gone(c)
    throw err
  }
  return day(c)
})

/** A dose that is in the day, or was skipped out of it: what has become of it. */
const inDay = (c: Ctx, dose: string, now: number) =>
  c.env.DB.prepare(
    `SELECT d.administered_at, d.skipped, d.missed, unixepoch(d.due_at) AS due FROM medication_doses d
     JOIN medications m ON m.id = d.medication_id JOIN cats c ON c.id = m.cat_id
     WHERE d.id = ? AND c.household_id = ? AND c.deceased_at IS NULL
       AND ${IS_MEDICINE}
       AND d.due_at BETWEEN ? AND ?`
  ).bind(dose, household(c), sqlTime(now - PAST), sqlTime(now + AHEAD))
    .first<{ administered_at: string | null; skipped: number; missed: number; due: number }>()

// A dose that can still be skipped or put off; NULL in an entry's `ref` otherwise.
const UNRESOLVED = `(SELECT id FROM medication_doses WHERE id = ? AND administered_at IS NULL AND skipped = 0 AND missed = 0)`

aura.post('/dose', async (c) => {
  const db = c.env.DB
  const body = await input(c)
  const key = text(body.key, KEY)
  const dose = text(body.dose, ID)
  if (!key || !dose) return bad(c)
  if (await entry(db, key)) return day(c)

  const now = seconds()
  const med = await medicineOf(db, dose)
  const known = await inDay(c, dose, now)
  if (!med || !known || known.skipped) return gone(c)
  if (known.administered_at !== null) return day(c, 409)

  try {
    await db.batch([
      db.prepare(
        `INSERT INTO aura_entries (key, what, at, ref, stock) VALUES (?, 'dose', ?,
           (SELECT id FROM medication_doses WHERE id = ? AND administered_at IS NULL AND skipped = 0),
           COALESCE((SELECT doses_remaining > 0 FROM medications WHERE id = ?), 0))`
      ).bind(key, now, dose, med.id),
      db.prepare('UPDATE medication_doses SET administered_at = ?, missed = 0 WHERE id = ?').bind(sqlTime(now), dose),
      db.prepare('UPDATE medications SET doses_remaining = doses_remaining - 1 WHERE id = ? AND doses_remaining > 0').bind(med.id),
      // As in the apps: the next dose is one interval after this one was given.
      ...reschedule(db, med, dose, now, addDays(userLocalToday(med.timezone), frequencyToDays(med.frequency, med.frequency_days))),
      forgetOldKeys(db, now),
    ])
  } catch (err) {
    if (await entry(db, key)) return day(c)
    if (!isConstraint(err)) throw err
    return day(c, 409) // somebody else gave or skipped it in the meantime
  }
  return day(c)
})

// Skipped as by the apps' own button: nothing leaves the supply and no later dose moves.
aura.post('/skip', async (c) => {
  const db = c.env.DB
  const body = await input(c)
  const key = text(body.key, KEY)
  const dose = text(body.dose, ID)
  if (!key || !dose) return bad(c)
  if (await entry(db, key)) return day(c)

  const now = seconds()
  const known = await inDay(c, dose, now)
  if (!known) return gone(c)
  if (known.administered_at !== null || known.skipped || known.missed) return day(c, 409)

  try {
    await db.batch([
      db.prepare(`INSERT INTO aura_entries (key, what, at, ref) VALUES (?, 'skip', ?, ${UNRESOLVED})`).bind(key, now, dose),
      db.prepare('UPDATE medication_doses SET skipped = 1, skip_reason = NULL, missed = 0 WHERE id = ?').bind(dose),
      forgetOldKeys(db, now),
    ])
  } catch (err) {
    if (await entry(db, key)) return day(c)
    if (!isConstraint(err)) throw err
    return day(c, 409)
  }
  return day(c)
})

// Put off as by the apps' own button: the cron reminds again once the time has passed.
aura.post('/snooze', async (c) => {
  const db = c.env.DB
  const body = await input(c)
  const key = text(body.key, KEY)
  const dose = text(body.dose, ID)
  const minutes = body.minutes
  if (!key || !dose || typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < 1 || minutes > 1440) return bad(c)
  if (await entry(db, key)) return day(c)

  const now = seconds()
  const until = now + minutes * 60
  const known = await inDay(c, dose, now)
  if (!known) return gone(c)
  if (known.administered_at !== null || known.skipped || known.missed || until <= known.due) return day(c, 409)

  try {
    await db.batch([
      db.prepare(`INSERT INTO aura_entries (key, what, at, ref, stock) VALUES (?, 'snooze', ?, ${UNRESOLVED}, ?)`)
        .bind(key, now, dose, until),
      // When the dose was last pushed, so that taking this back can put it back.
      db.prepare(
        `INSERT INTO aura_entries (key, what, at, ref, stock)
         SELECT ?, 'pushed', ?, id, COALESCE(unixepoch(notification_sent_at), 0) FROM medication_doses WHERE id = ?`
      ).bind(`was:${key}`, now, dose),
      db.prepare('UPDATE medication_doses SET snoozed_until = ?, notification_sent_at = NULL WHERE id = ?')
        .bind(sqlTime(until), dose),
      forgetOldKeys(db, now),
    ])
  } catch (err) {
    if (await entry(db, key)) return day(c)
    if (!isConstraint(err)) throw err
    return day(c, 409)
  }
  return day(c)
})

aura.post('/undo', async (c) => {
  const db = c.env.DB
  const key = text((await input(c)).key, KEY)
  if (!key) return bad(c)

  const was = await entry(db, key)
  if (!was) return day(c, 409) // nothing of Aura's
  const undoKey = `undo:${key}`
  if (await entry(db, undoKey)) return day(c)
  const now = seconds()
  if (now - was.at > UNDO_FOR) return day(c, 409)

  try {
    if (was.what === 'dose') {
      const med = await medicineOf(db, was.ref)
      if (!med) return day(c, 409)
      const before = await db.prepare(
        `SELECT MAX(administered_at) AS at FROM medication_doses WHERE medication_id = ? AND id != ?`
      ).bind(med.id, was.ref).first<{ at: string | null }>()
      const anchor = before?.at
        ? addDays(utcToLocal(before.at, med.timezone ?? 'UTC').date, frequencyToDays(med.frequency, med.frequency_days))
        : med.start_date
      await db.batch([
        // Only while the dose is as Aura left it.
        db.prepare(
          `INSERT INTO aura_entries (key, what, at, ref) VALUES (?, 'undo', ?,
             (SELECT id FROM medication_doses WHERE id = ? AND administered_at = ? AND skipped = 0))`
        ).bind(undoKey, now, was.ref, sqlTime(was.at)),
        db.prepare('UPDATE medication_doses SET administered_at = NULL WHERE id = ?').bind(was.ref),
        db.prepare('UPDATE medications SET doses_remaining = doses_remaining + ? WHERE id = ?').bind(was.stock, med.id),
        ...reschedule(db, med, was.ref, now, anchor),
      ])
    } else if (was.what === 'skip') {
      await db.batch([
        // Only while the dose is as Aura left it: the apps' "dismiss" gives a reason, Aura none.
        db.prepare(
          `INSERT INTO aura_entries (key, what, at, ref) VALUES (?, 'undo', ?,
             (SELECT id FROM medication_doses
              WHERE id = ? AND skipped = 1 AND skip_reason IS NULL AND administered_at IS NULL))`
        ).bind(undoKey, now, was.ref),
        db.prepare('UPDATE medication_doses SET skipped = 0 WHERE id = ?').bind(was.ref),
      ])
    } else if (was.what === 'snooze') {
      const pushed = (await entry(db, `was:${key}`))?.stock
      const before = pushed ? sqlTime(pushed) : null
      // The cron pushes, on the hour, the doses due in that hour. One with no push to its name whose
      // hour has begun would not get one any more, so it is left as put off until now: the next run
      // reminds. A push sent since the snooze stands.
      const nextHour = sqlTime((Math.floor(now / HOUR) + 1) * HOUR)
      await db.batch([
        db.prepare(
          `INSERT INTO aura_entries (key, what, at, ref) VALUES (?, 'undo', ?,
             (SELECT id FROM medication_doses
              WHERE id = ? AND snoozed_until = ? AND administered_at IS NULL AND skipped = 0))`
        ).bind(undoKey, now, was.ref, sqlTime(was.stock)),
        db.prepare(
          `UPDATE medication_doses
           SET snoozed_until = CASE WHEN COALESCE(notification_sent_at, ?) IS NULL AND due_at < ? THEN ? END,
               notification_sent_at = COALESCE(notification_sent_at, ?)
           WHERE id = ?`
        ).bind(before, nextHour, sqlTime(now), before, was.ref),
      ])
    } else {
      await db.batch([
        db.prepare(`INSERT INTO aura_entries (key, what, at, ref) VALUES (?, 'undo', ?, ?)`).bind(undoKey, now, was.ref),
        db.prepare('DELETE FROM measurements WHERE id = ?').bind(was.ref),
      ])
    }
  } catch (err) {
    if (await entry(db, undoKey)) return day(c)
    if (!isConstraint(err)) throw err
    return day(c, 409)
  }
  return day(c)
})

/** The transaction was refused by the entry's own row, and not by something that broke. */
function isConstraint(err: unknown): boolean {
  return err instanceof Error && /constraint failed: aura_entries\./.test(err.message)
}

interface Medicine {
  id: string; frequency: string; frequency_days: number | null; reminder_time: string
  start_date: string; end_date: string | null; schedule_mode: string | null; day_of_month: number | null
  timezone: string | null
}

const medicineOf = (db: DB, dose: string) =>
  db.prepare(
    `SELECT m.id, m.frequency, m.frequency_days, m.reminder_time, m.start_date, m.end_date, m.schedule_mode,
            m.day_of_month, u.timezone
     FROM medication_doses d JOIN medications m ON m.id = d.medication_id JOIN users u ON u.id = m.user_id
     WHERE d.id = ?`
  ).bind(dose).first<Medicine>()

/** For a medicine that counts from the last dose: its coming doses, laid out again from `anchor`. */
function reschedule(db: DB, med: Medicine, dose: string, now: number, anchor: string) {
  // The apps' own rule for which items re-anchor: never a taper or a calendar-monthly item.
  if (!reanchors(med)) return []
  const from = sqlTime(now)
  const due = generateDoses(
    med.id, anchor, med.reminder_time, med.frequency, med.frequency_days, med.end_date, windowEnd90(), med.timezone,
    generationWindowStart(med.frequency, med.frequency_days, med.timezone),
  ).map((d) => d.due_at).filter((at) => at > from)
  return [
    db.prepare(
      `DELETE FROM medication_doses
       WHERE medication_id = ? AND id != ? AND administered_at IS NULL AND skipped = 0 AND due_at > ?`
    ).bind(med.id, dose, from),
    db.prepare(
      'INSERT OR IGNORE INTO medication_doses (medication_id, due_at) SELECT ?, value FROM json_each(?)'
    ).bind(med.id, JSON.stringify(due)),
  ]
}

export default aura
