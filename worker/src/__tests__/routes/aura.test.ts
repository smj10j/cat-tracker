import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import { env, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test'
import worker from '../../index'
import authRoutes from '../../routes/auth'
import cats from '../../routes/cats'
import configRoutes from '../../routes/config'
import household, { householdPublic } from '../../routes/household'
import importRoute from '../../routes/import'
import journal from '../../routes/journal'
import measurements from '../../routes/measurements'
import medications from '../../routes/medications'
import notificationPrefs from '../../routes/notificationPrefs'
import { applySchema, clearDb, seedUser, seedSession, authedHeaders, bearerHeaders } from '../helpers'

const TOKEN = 'made-up-aura-token-for-these-tests-only'
const SET = { AURA_TOKEN: TOKEN, AURA_HOUSEHOLD_ID: 'hh-1' }
const HOUR = 3600_000

interface Dose { id: string; name: string; amount: string; due: string; given: string; snoozed?: string }
interface Day {
  version: number; at: string; can: string[]
  cats: { id: string; name: string; fed: string[]; weight?: { grams: number; at: string }; medicine: Dose[]; skipped: Omit<Dose, 'given'>[]; photo?: string }[]
}

async function call(path: string, init: RequestInit = {}, settings: Record<string, string | undefined> = SET): Promise<Response> {
  const ctx = createExecutionContext()
  const res = await worker.fetch(new Request(`http://localhost${path}`, init), { ...env, ...settings } as never, ctx)
  await waitOnExecutionContext(ctx)
  return res
}

const getDay = async () => {
  const res = await call('/aura/v1/day', { headers: bearerHeaders(TOKEN) })
  expect(res.status).toBe(200)
  return await res.json() as Day
}

const post = (what: string, body: unknown) =>
  call(`/aura/v1/${what}`, { method: 'POST', headers: bearerHeaders(TOKEN), body: typeof body === 'string' ? body : JSON.stringify(body) })

const sqlTime = (ms: number) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19)
const count = async (sql: string) => (await env.DB.prepare(sql).first<{ n: number }>())!.n
const later = (secs: number) => env.DB.prepare('UPDATE aura_entries SET at = at - ?').bind(secs).run()

async function addMeasurement(cat: string, type: string, value: number, unit: string, ms: number) {
  await env.DB.prepare('INSERT INTO measurements (cat_id, type, value, unit, measured_at) VALUES (?, ?, ?, ?, ?)')
    .bind(cat, type, value, unit, new Date(ms).toISOString()).run()
}

async function addMedicine(id: string, cat: string, more: Record<string, unknown> = {}) {
  const row: Record<string, unknown> = {
    id, cat_id: cat, user_id: 'user-1', name: 'Pill', type: 'pill', dose: 'half', frequency: 'daily',
    reminder_time: '09:00', start_date: '2026-01-01', ...more,
  }
  const names = Object.keys(row)
  await env.DB.prepare(`INSERT INTO medications (${names.join(',')}) VALUES (${names.map(() => '?').join(',')})`)
    .bind(...Object.values(row)).run()
}

const addDose = (id: string, med: string, ms: number, given: string | null = null, skipped = 0) =>
  env.DB.prepare('INSERT INTO medication_doses (id, medication_id, due_at, administered_at, skipped) VALUES (?, ?, ?, ?, ?)')
    .bind(id, med, sqlTime(ms), given, skipped).run()

beforeAll(async () => { await applySchema() })

beforeEach(async () => {
  await clearDb()
  await seedUser()
  await env.DB.batch([
    env.DB.prepare("INSERT INTO households (id, name, owner_user_id) VALUES ('hh-1', 'One', 'user-1'), ('hh-2', 'Two', 'user-1')"),
    env.DB.prepare(`INSERT INTO household_members (household_id, user_id, role, status) VALUES ('hh-1', 'user-1', 'admin', 'active')`),
    env.DB.prepare(`INSERT INTO cats (id, name, birthdate, household_id, deceased_at, created_at) VALUES
      ('luna', 'Luna', '2020-01-01', 'hh-1', NULL, '2026-01-01'), ('oscar', 'Oscar', '2020-01-01', 'hh-1', NULL, '2026-01-02'),
      ('past', 'Past', '2020-01-01', 'hh-1', '2025-01-01', '2026-01-03'), ('other', 'Other', '2020-01-01', 'hh-2', NULL, '2026-01-04')`),
  ])
})

describe('Aura: who gets in', () => {
  const PUBLIC = new Set([
    'GET /api/health', 'GET /api/config', 'GET /api/auth/login', 'GET /api/auth/callback', 'POST /api/auth/callback',
    'POST /api/auth/apple-native', 'POST /api/auth/logout', 'GET /api/household/invites/preview',
  ])
  const all = [
    ...[authRoutes, configRoutes, householdPublic, importRoute, journal, measurements, medications, notificationPrefs]
      .flatMap((r) => r.routes.map((x) => ({ method: x.method, path: `/api${x.path}` }))),
    ...cats.routes.map((x) => ({ method: x.method, path: `/api/cats${x.path}` })),
    ...household.routes.map((x) => ({ method: x.method, path: `/api/household${x.path}` })),
    { method: 'GET', path: '/api/health' },
  ].filter((r) => r.method !== 'ALL').map((r) => ({ ...r, path: r.path.replace(/\/$/, '') }))

  it('its token opens no other route', async () => {
    expect(all.length).toBeGreaterThan(45)
    for (const { method, path } of all) {
      const url = path.replace(/:[a-zA-Z]+/g, 'luna')
      const body = method === 'GET' ? undefined : '{}'
      for (const headers of [bearerHeaders(TOKEN), authedHeaders(TOKEN)]) {
        const res = await call(url, { method, headers, body, redirect: 'manual' })
        if (PUBLIC.has(`${method} ${path}`)) {
          const without = await call(url, { method, body, redirect: 'manual' })
          expect(res.status, `${method} ${path}`).toBe(without.status)
        } else {
          expect(res.status, `${method} ${path}`).toBe(401)
        }
      }
    }
  })

  it('no other sign-in opens the prefix', async () => {
    const session = await seedSession('user-1')
    expect((await call('/api/cats', { headers: bearerHeaders(session) })).status).toBe(200)
    const tries: Record<string, string>[] = [
      {}, bearerHeaders(session), authedHeaders(session), authedHeaders(TOKEN), bearerHeaders(''), bearerHeaders(`${TOKEN}x`),
      bearerHeaders(TOKEN.slice(0, -1)), { Authorization: TOKEN }, { Authorization: `Basic ${TOKEN}` },
    ]
    for (const headers of tries) {
      expect((await call('/aura/v1/day', { headers })).status).toBe(401)
      expect((await call('/aura/v1/photo/luna', { headers })).status).toBe(401)
      for (const what of ['feed', 'dose', 'weight', 'undo', 'skip', 'snooze']) {
        expect((await call(`/aura/v1/${what}`, { method: 'POST', headers, body: '{"key":"key-00001","cat":"luna","after":"","grams":4000}' })).status).toBe(401)
      }
    }
    expect((await call(`/aura/v1/day?token=${TOKEN}`)).status).toBe(401)
    expect(await count('SELECT COUNT(*) AS n FROM measurements')).toBe(0)
  })

  it("answers as if it didn't exist until both settings are there", async () => {
    const nowhere = await call('/nowhere/v1/day')
    const nothing = await nowhere.text()
    for (const settings of [
      {}, { AURA_TOKEN: TOKEN }, { AURA_HOUSEHOLD_ID: 'hh-1' }, { AURA_TOKEN: '', AURA_HOUSEHOLD_ID: 'hh-1' },
      { AURA_TOKEN: 'too-short', AURA_HOUSEHOLD_ID: 'hh-1' },
    ]) {
      for (const headers of [{}, bearerHeaders(TOKEN), bearerHeaders(''), bearerHeaders('too-short')] as Record<string, string>[]) {
        const res = await call('/aura/v1/day', { headers }, { AURA_TOKEN: undefined, AURA_HOUSEHOLD_ID: undefined, ...settings })
        expect(res.status).toBe(nowhere.status)
        expect(await res.text()).toBe(nothing)
      }
    }
  })

  it('has nothing else under the prefix', async () => {
    for (const [method, path] of [['GET', 'feed'], ['POST', 'day'], ['DELETE', 'day'], ['GET', 'cats'], ['GET', '']]) {
      expect((await call(`/aura/v1/${path}`, { method, headers: bearerHeaders(TOKEN) })).status).toBe(404)
    }
  })
})

describe('Aura: a cat\'s photo', () => {
  const PICTURE = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3])
  const photo = (id: string) => call(`/aura/v1/photo/${id}`, { headers: bearerHeaders(TOKEN) })
  const give = async (cat: string, v: string) => {
    await env.PHOTOS.put(`cats/${cat}/photo.jpg`, PICTURE, { httpMetadata: { contentType: 'image/jpeg' } })
    await env.DB.prepare('UPDATE cats SET photo_url = ? WHERE id = ?').bind(`https://photos.example/cats/${cat}/photo.jpg${v}`, cat).run()
  }

  it('is as it was saved, and the day has a mark for it that changes when it does, and never its address', async () => {
    await give('luna', '?v=1760000000001')
    const first = await getDay()
    expect(first.cats.map((c) => c.photo)).toEqual(['1760000000001', undefined])
    expect(JSON.stringify(first)).not.toContain('photos.example')
    const res = await photo('luna')
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('image/jpeg')
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PICTURE)

    await give('luna', '?v=1760000000002')
    expect((await getDay()).cats[0]!.photo).toBe('1760000000002')
    await give('luna', '') // from before photos had a version
    expect((await getDay()).cats[0]!.photo).toBe('1')
  })

  it('is there only for a living cat of the household that has one', async () => {
    for (const cat of ['past', 'other']) await give(cat, '?v=1')
    await env.PHOTOS.put('cats/oscar/photo.jpg', PICTURE) // taken off the cat, and still in the bucket
    for (const id of ['past', 'other', 'oscar', 'luna', 'nobody', '..%2Fother', 'x'.repeat(65)]) {
      expect((await photo(id)).status, id).toBe(404)
    }
  })

  // `PUT /api/cats/:id` lets an editor set any address as a cat's photo. Aura's door reads the
  // cat's own place in the bucket and nothing else, whatever that address says.
  it('is the cat\'s own stored picture, whatever address the cat was given: none is followed', async () => {
    const OTHERS = new Uint8Array([0xff, 0xd8, 0xff, 9, 9, 9])
    await give('luna', '?v=1')
    await env.PHOTOS.put('cats/other/photo.jpg', OTHERS, { httpMetadata: { contentType: 'image/jpeg' } })
    const out = vi.spyOn(globalThis, 'fetch')
    try {
      for (const address of [
        'https://elsewhere.example/x.jpg',                // somewhere else altogether
        'https://photos.example/cats/other/photo.jpg',    // another household's cat, in the same bucket
        'cats/other/photo.jpg', '../other/photo.jpg',
      ]) {
        await env.DB.prepare('UPDATE cats SET photo_url = ? WHERE id = ?').bind(address, 'luna').run()
        const res = await photo('luna')
        expect(res.status, address).toBe(200)
        expect(new Uint8Array(await res.arrayBuffer()), address).toEqual(PICTURE)
        const day = await getDay()
        expect(day.cats[0]!.photo, address).toBe('1')
        expect(JSON.stringify(day)).not.toContain('example')
      }
      expect(out).not.toHaveBeenCalled()

      // With such an address and nothing stored for the cat itself, there is no photo.
      await env.PHOTOS.delete('cats/luna/photo.jpg')
      expect((await photo('luna')).status).toBe(404)
      expect(out).not.toHaveBeenCalled()
    } finally {
      out.mockRestore()
    }
  })
})

describe('Aura: the day', () => {
  it('has the household\'s living cats, their feeds, last weight and medicine', async () => {
    const now = Date.now()
    await addMeasurement('luna', 'food', 3, 'scale', now - 9 * HOUR)
    await addMeasurement('luna', 'food', 1, 'scale', now - 20 * HOUR)
    await addMeasurement('luna', 'food', 0, 'scale', now - 2 * HOUR)  // ate nothing
    await addMeasurement('luna', 'food', 3, 'scale', now - 40 * HOUR) // too long ago
    await addMeasurement('luna', 'water', 3, 'scale', now - HOUR)
    await addMeasurement('luna', 'weight', 10, 'lbs', now - 90 * 24 * HOUR)
    await addMeasurement('luna', 'weight', 4.31, 'kg', now - 72 * HOUR)
    await addMedicine('med-1', 'luna', { name: 'Thyroid\n tablet\u200b', dose: 'x'.repeat(50) })
    await addDose('given', 'med-1', now - 5 * HOUR, sqlTime(now - 4 * HOUR))
    await addDose('due', 'med-1', now + 5 * HOUR)
    // A taper step's own amount goes with its dose
    await env.DB.prepare("UPDATE medication_doses SET dose_amount = '0.27 ml' WHERE id = 'due'").run()
    await addDose('skipped', 'med-1', now - 6 * HOUR, null, 1)
    await addDose('old', 'med-1', now - 37 * HOUR)
    await addDose('far', 'med-1', now + 25 * HOUR)
    await addMedicine('med-2', 'luna', { type: 'exam' })
    await addDose('exam', 'med-2', now + HOUR)
    await addMedicine('med-3', 'luna', { is_active: 0 })
    await addDose('ended', 'med-3', now + HOUR)
    await addMedicine('med-4', 'other')
    await addDose('elsewhere', 'med-4', now + HOUR)
    // An as-needed item: the apps' "log a dose" leaves a given dose row, which is not something due.
    await addMedicine('med-5', 'luna', { frequency: 'as_needed' })
    await addDose('logged', 'med-5', now - 3 * HOUR, sqlTime(now - 3 * HOUR))

    const day = await getDay()
    expect(day.version).toBe(1)
    expect(Math.abs(Date.parse(day.at) - now)).toBeLessThan(10_000)
    expect(day.cats.map((c) => c.name)).toEqual(['Luna', 'Oscar'])
    const sec = (ms: number) => new Date(Math.floor(ms / 1000) * 1000).toISOString().replace('.000Z', 'Z')
    expect(day.cats[0]).toEqual({
      id: 'luna', name: 'Luna',
      fed: [sec(now - 20 * HOUR), sec(now - 9 * HOUR)],
      weight: { grams: 4310, at: sec(now - 72 * HOUR) },
      medicine: [
        { id: 'given', name: 'Thyroid tablet', amount: 'x'.repeat(39) + '…', due: sec(now - 5 * HOUR), given: sec(now - 4 * HOUR) },
        { id: 'due', name: 'Thyroid tablet', amount: '0.27 ml', due: sec(now + 5 * HOUR), given: '' },
      ],
      skipped: [{ id: 'skipped', name: 'Thyroid tablet', amount: 'x'.repeat(39) + '…', due: sec(now - 6 * HOUR) }],
    })
    expect(day.cats[1]).toEqual({ id: 'oscar', name: 'Oscar', fed: [], medicine: [], skipped: [] })
  })
})

describe('Aura: noting', () => {
  it('a feed counts once, however often its key comes', async () => {
    const body = { key: 'key-00001', cat: 'luna', after: '' }
    const answers = await Promise.all([post('feed', body), post('feed', body), post('feed', body)])
    answers.push(await post('feed', body))
    for (const res of answers) {
      expect(res.status).toBe(200)
      expect((await res.json() as Day).cats[0]!.fed).toHaveLength(1)
    }
    const rows = await env.DB.prepare('SELECT cat_id, type, value, unit FROM measurements').all()
    // As the apps would log "ate All", so it lands in the Food tab on both platforms.
    expect(rows.results).toEqual([{ cat_id: 'luna', type: 'food', value: 3, unit: 'scale' }])
  })

  it('a feed stored the old way, as `fed`, still counts as fed', async () => {
    await addMeasurement('luna', 'fed', 1, 'scale', Date.now() - HOUR)
    expect((await getDay()).cats[0]!.fed).toHaveLength(1)
    expect((await post('feed', { key: 'key-00001', cat: 'luna', after: '' })).status).toBe(409)
  })

  it('a cat fed since `after` is not fed again', async () => {
    const now = Date.now()
    await addMeasurement('luna', 'food', 2, 'scale', now - HOUR)
    for (const after of ['', new Date(now - 5 * HOUR).toISOString()]) {
      const res = await post('feed', { key: 'key-00001', cat: 'luna', after })
      expect(res.status).toBe(409)
      expect((await res.json() as Day).cats[0]!.fed).toHaveLength(1)
    }
    expect((await post('feed', { key: 'key-00002', cat: 'luna', after: (await getDay()).cats[0]!.fed[0] })).status).toBe(200)
    expect((await getDay()).cats[0]!.fed).toHaveLength(2)
  })

  it('two taps at once with the same `after` are one feed', async () => {
    const both = await Promise.all(['key-00001', 'key-00002'].map((key) => post('feed', { key, cat: 'luna', after: '' })))
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    expect(await count('SELECT COUNT(*) AS n FROM measurements')).toBe(1)
  })

  it('a weight is kept in the unit of the last one', async () => {
    const res = await post('weight', { key: 'key-00001', cat: 'luna', grams: 4310 })
    expect(res.status).toBe(200)
    expect(Math.abs((await res.json() as Day).cats[0]!.weight!.grams - 4310)).toBeLessThan(3)
    await addMeasurement('oscar', 'weight', 5, 'kg', Date.now() - HOUR)
    await post('weight', { key: 'key-00002', cat: 'oscar', grams: 5120 })
    await post('weight', { key: 'key-00002', cat: 'oscar', grams: 5120 })
    const rows = await env.DB.prepare("SELECT value, unit FROM measurements WHERE type = 'weight' ORDER BY cat_id, value").all()
    expect(rows.results).toEqual([{ value: 9.5, unit: 'lbs' }, { value: 5, unit: 'kg' }, { value: 5.12, unit: 'kg' }])
  })

  it('a dose is given once and takes one from the supply', async () => {
    await addMedicine('med-1', 'luna', { doses_remaining: 5 })
    await addDose('dose-1', 'med-1', Date.now() - HOUR)
    expect((await post('dose', { key: 'key-00001', dose: 'dose-1' })).status).toBe(200)
    const again = await post('dose', { key: 'key-00001', dose: 'dose-1' })
    expect(again.status).toBe(200)
    expect((await again.json() as Day).cats[0]!.medicine[0]!.given).not.toBe('')
    expect((await post('dose', { key: 'key-00002', dose: 'dose-1' })).status).toBe(409)
    expect(await count('SELECT doses_remaining AS n FROM medications')).toBe(4)
  })

  it('two people giving a dose at once give it once', async () => {
    await addMedicine('med-1', 'luna', { doses_remaining: 5 })
    await addDose('dose-1', 'med-1', Date.now() - HOUR)
    const both = await Promise.all(['key-00001', 'key-00002'].map((key) => post('dose', { key, dose: 'dose-1' })))
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    expect(await count('SELECT doses_remaining AS n FROM medications')).toBe(4)
  })

  it('refuses cats and doses that aren\'t in the day', async () => {
    await addMedicine('med-1', 'luna')
    await addDose('far', 'med-1', Date.now() + 48 * HOUR)
    await addDose('skipped', 'med-1', Date.now(), null, 1)
    await addMedicine('med-2', 'other')
    await addDose('elsewhere', 'med-2', Date.now())
    await addMedicine('med-3', 'luna', { frequency: 'as_needed' })
    await addDose('as-needed', 'med-3', Date.now())
    for (const cat of ['other', 'past', 'nobody']) {
      expect((await post('feed', { key: 'key-00001', cat, after: '' })).status).toBe(404)
      expect((await post('weight', { key: 'key-00001', cat, grams: 4000 })).status).toBe(404)
    }
    for (const dose of ['far', 'skipped', 'elsewhere', 'as-needed', 'nothing']) {
      expect((await post('dose', { key: 'key-00001', dose })).status).toBe(404)
    }
    expect(await count('SELECT COUNT(*) AS n FROM measurements')).toBe(0)
    expect(await count('SELECT COUNT(*) AS n FROM medication_doses WHERE administered_at IS NOT NULL')).toBe(0)
  })

  it('refuses what is malformed or too large, and logs nothing', async () => {
    const logs = (['log', 'warn', 'error', 'info'] as const).map((m) => vi.spyOn(console, m))
    const key = 'key-00001'
    const cases: [string, unknown][] = [
      ['feed', 'not json'], ['feed', '[]'], ['feed', 'null'], ['feed', { key, cat: 'luna' }], ['feed', { key, cat: 'luna', after: 'yesterday' }],
      ['feed', { key, cat: 'luna', after: '2026-01-01' }], ['feed', { key, cat: 7, after: '' }], ['feed', { cat: 'luna', after: '' }],
      ['feed', { key: 'undo:key-1', cat: 'luna', after: '' }], ['feed', { key: 'k'.repeat(65), cat: 'luna', after: '' }],
      ['weight', { key, cat: 'luna', grams: '4000' }], ['weight', { key, cat: 'luna', grams: 0 }], ['weight', { key, cat: 'luna', grams: 4000.5 }],
      ['weight', { key, cat: 'luna', grams: 20_001 }], ['dose', { key }], ['dose', { key, dose: "x' OR 1=1" }], ['undo', {}],
    ]
    for (const [what, body] of cases) expect((await post(what, body)).status, JSON.stringify(body)).toBe(400)
    expect((await post('feed', { key, cat: 'luna', after: '', more: 'x'.repeat(3000) })).status).toBe(400)
    await post('feed', { key, cat: 'luna', after: '' })
    await post('feed', { key: 'key-00002', cat: 'luna', after: '' })
    expect(await count('SELECT COUNT(*) AS n FROM measurements')).toBe(1)
    for (const log of logs) { expect(log).not.toHaveBeenCalled(); log.mockRestore() }
  })
})

describe('Aura: taking back', () => {
  it('a feed and a weight, once, and nobody else\'s', async () => {
    await addMeasurement('luna', 'weight', 9, 'lbs', Date.now() - HOUR)
    await post('feed', { key: 'key-00001', cat: 'luna', after: '' })
    await post('weight', { key: 'key-00002', cat: 'luna', grams: 5000 })
    expect((await post('undo', { key: 'key-00001' })).status).toBe(200)
    expect((await post('undo', { key: 'key-00001' })).status).toBe(200)
    const res = await post('undo', { key: 'key-00002' })
    expect((await res.json() as Day).cats[0]).toMatchObject({ fed: [], weight: { grams: 4082 } })
    expect((await post('undo', { key: 'key-00099' })).status).toBe(409)
    expect(await count('SELECT COUNT(*) AS n FROM measurements')).toBe(1)
  })

  it('not after ten minutes', async () => {
    await addMedicine('med-1', 'luna', { doses_remaining: 5 })
    await addDose('dose-1', 'med-1', Date.now() - HOUR)
    await post('feed', { key: 'key-00001', cat: 'luna', after: '' })
    await post('dose', { key: 'key-00002', dose: 'dose-1' })
    await later(601)
    for (const key of ['key-00001', 'key-00002']) expect((await post('undo', { key })).status).toBe(409)
    const day = await getDay()
    expect(day.cats[0]!.fed).toHaveLength(1)
    expect(day.cats[0]!.medicine[0]!.given).not.toBe('')
    expect(await count('SELECT doses_remaining AS n FROM medications')).toBe(4)
  })

  it('a dose puts back the supply, once', async () => {
    await addMedicine('med-1', 'luna', { doses_remaining: 5 })
    await addDose('dose-1', 'med-1', Date.now() - HOUR)
    await post('dose', { key: 'key-00001', dose: 'dose-1' })
    const all = await Promise.all([1, 2, 3].map(() => post('undo', { key: 'key-00001' })))
    expect(all.map((r) => r.status)).toEqual([200, 200, 200])
    expect((await getDay()).cats[0]!.medicine[0]!.given).toBe('')
    expect(await count('SELECT doses_remaining AS n FROM medications')).toBe(5)
    // An empty supply stays empty, and one that isn't counted stays uncounted.
    for (const left of [0, null]) {
      await env.DB.prepare('UPDATE medications SET doses_remaining = ?').bind(left).run()
      expect((await post('dose', { key: `key-of-${left}`, dose: 'dose-1' })).status).toBe(200)
      expect((await post('undo', { key: `key-of-${left}` })).status).toBe(200)
      expect((await env.DB.prepare('SELECT doses_remaining AS n FROM medications').first<{ n: number | null }>())!.n).toBe(left)
    }
  })

  it('a dose puts back the next due date of a medicine counted from the last dose', async () => {
    const session = await seedSession('user-1')
    await env.DB.prepare("UPDATE users SET timezone = 'America/New_York'").run()
    // Due every 7 days since the day before yesterday: made by the tracker's own route.
    const made = await call('/api/medications', {
      method: 'POST', headers: bearerHeaders(session),
      body: JSON.stringify({
        cat_id: 'luna', name: 'Pill', type: 'pill', frequency: 'weekly', schedule_mode: 'interval', reminder_time: '09:00',
        start_date: new Date(Date.now() - 24 * HOUR).toISOString().slice(0, 10), doses_remaining: 3,
      }),
    })
    expect(made.status).toBe(201)
    const schedule = async () => (await env.DB.prepare(
      'SELECT due_at, administered_at IS NOT NULL AS given FROM medication_doses ORDER BY due_at'
    ).all()).results
    const before = await schedule()
    const dose = (await getDay()).cats[0]!.medicine[0]!

    expect((await post('dose', { key: 'key-00001', dose: dose.id })).status).toBe(200)
    const given = await schedule()
    expect(given[0]).toMatchObject({ given: 1 })
    expect(given[1]).not.toEqual(before[1])
    const next = Date.parse(`${(given[1] as { due_at: string }).due_at.replace(' ', 'T')}Z`)
    expect(Math.abs(next - Date.now() - 7 * 24 * HOUR)).toBeLessThan(25 * HOUR)

    expect((await post('undo', { key: 'key-00001' })).status).toBe(200)
    expect(await schedule()).toEqual(before)
    expect(await count('SELECT doses_remaining AS n FROM medications')).toBe(3)
  })

  it('not a dose that somebody has changed since', async () => {
    await addMedicine('med-1', 'luna', { doses_remaining: 5 })
    await addDose('dose-1', 'med-1', Date.now() - HOUR)
    await post('dose', { key: 'key-00001', dose: 'dose-1' })
    await env.DB.prepare("UPDATE medication_doses SET administered_at = '2026-01-01 08:00:00'").run()
    expect((await post('undo', { key: 'key-00001' })).status).toBe(409)
    expect(await count('SELECT doses_remaining AS n FROM medications')).toBe(4)
  })
})

describe('Aura: skipping and putting off', () => {
  const ASKS = [['skip', {}], ['snooze', { minutes: 60 }]] as const
  const row = () => env.DB.prepare(
    `SELECT administered_at, skipped, skip_reason, missed, snoozed_until, notification_sent_at
     FROM medication_doses WHERE id = 'dose-1'`
  ).first<Record<string, unknown>>()
  const set = (assignment: string, ...values: unknown[]) =>
    env.DB.prepare(`UPDATE medication_doses SET ${assignment} WHERE id = 'dose-1'`).bind(...values).run()
  const supply = () => count('SELECT doses_remaining AS n FROM medications')
  const due = async (ms: number, more: Record<string, unknown> = {}) => {
    await addMedicine('med-1', 'luna', { doses_remaining: 5, ...more })
    await addDose('dose-1', 'med-1', ms)
  }
  const cat = async (res: Response) => (await res.json() as Day).cats[0]!

  it('the day says both can be done', async () => {
    expect((await getDay()).can).toEqual(['skip', 'snooze'])
  })

  it('a skip counts once, leaves the supply and the schedule, and moves the dose to `skipped`', async () => {
    await due(Date.now() - HOUR, { frequency: 'weekly', schedule_mode: 'interval' })
    await addDose('dose-2', 'med-1', Date.now() + 7 * 24 * HOUR)
    await set('missed = 0, notification_sent_at = ?', '2026-01-01 00:00:00')
    const answers = await Promise.all([1, 2, 3].map(() => post('skip', { key: 'key-00001', dose: 'dose-1' })))
    answers.push(await post('skip', { key: 'key-00001', dose: 'dose-1' }))
    expect(answers.map((r) => r.status)).toEqual([200, 200, 200, 200])
    const luna = await cat(answers[3]!)
    expect(luna.medicine).toEqual([])
    expect(luna.skipped.map((d) => d.id)).toEqual(['dose-1'])
    expect(await row()).toMatchObject({ skipped: 1, skip_reason: null, administered_at: null, notification_sent_at: '2026-01-01 00:00:00' })
    expect(await supply()).toBe(5)
    expect(await count('SELECT COUNT(*) AS n FROM medication_doses')).toBe(2)
  })

  it('a snooze counts once from now, says until when, and may be snoozed again', async () => {
    await due(Date.now() - HOUR)
    await set('notification_sent_at = ?', '2026-01-01 00:00:00')
    const before = Date.now()
    const answers = await Promise.all([1, 2].map(() => post('snooze', { key: 'key-00001', dose: 'dose-1', minutes: 60 })))
    expect(answers.map((r) => r.status)).toEqual([200, 200])
    const first = (await getDay()).cats[0]!.medicine[0]!.snoozed!
    expect(Math.abs(Date.parse(first) - before - HOUR)).toBeLessThan(10_000)
    expect((await row())!.notification_sent_at).toBeNull()
    expect(await supply()).toBe(5)
    expect((await post('snooze', { key: 'key-00002', dose: 'dose-1', minutes: 1440 })).status).toBe(200)
    expect(Date.parse((await getDay()).cats[0]!.medicine[0]!.snoozed!)).toBeGreaterThan(Date.parse(first))
    // Once its time has come, the day no longer says so.
    await set('snoozed_until = ?', sqlTime(Date.now() - 1000))
    expect((await getDay()).cats[0]!.medicine[0]!.snoozed).toBeUndefined()
  })

  it('of two at once, only one thing is done to a dose', async () => {
    for (const other of ['skip', 'dose']) {
      await env.DB.batch([env.DB.prepare('DELETE FROM medications'), env.DB.prepare('DELETE FROM aura_entries')])
      await due(Date.now() - HOUR)
      const both = await Promise.all([post('skip', { key: 'key-00001', dose: 'dose-1' }), post(other, { key: 'key-00002', dose: 'dose-1' })])
      // A dose skipped before `dose` looks for it is no longer in `medicine`: 404, as before.
      const [done, refused] = both.map((r) => r.status).sort()
      expect(done, other).toBe(200)
      expect(other === 'skip' ? [409] : [409, 404], other).toContain(refused)
      const is = (await row())!
      expect(Number(is.skipped) + Number(is.administered_at !== null), other).toBe(1)
    }
  })

  it('not a dose that was given, skipped or missed already', async () => {
    await due(Date.now() - HOUR)
    for (const state of ["administered_at = '2026-01-01 08:00:00'", 'skipped = 1', 'missed = 1']) {
      await set('administered_at = NULL, skipped = 0, missed = 0')
      await set(state)
      const before = await row()
      for (const [what, more] of ASKS) {
        const res = await post(what, { key: 'key-00001', dose: 'dose-1', ...more })
        expect(res.status, `${what}: ${state}`).toBe(409)
        expect((await res.json() as Day).version).toBe(1)
      }
      expect(await row()).toEqual(before)
    }
    expect(await count('SELECT COUNT(*) AS n FROM aura_entries')).toBe(0)
  })

  it('nor one that isn\'t in the day', async () => {
    await due(Date.now() + 48 * HOUR)
    await addMedicine('med-2', 'other')
    await addDose('elsewhere', 'med-2', Date.now())
    await addMedicine('med-3', 'luna', { frequency: 'as_needed' })
    await addDose('as-needed', 'med-3', Date.now())
    for (const [what, more] of ASKS) {
      for (const dose of ['dose-1', 'elsewhere', 'as-needed', 'nothing']) {
        expect((await post(what, { key: 'key-00001', dose, ...more })).status, `${what} ${dose}`).toBe(404)
      }
    }
    expect(await count('SELECT COUNT(*) AS n FROM medication_doses WHERE skipped = 1 OR snoozed_until IS NOT NULL')).toBe(0)
  })

  it('minutes are a whole number from 1 to 1,440, and reach past when the dose is due', async () => {
    await due(Date.now() + 2 * HOUR)
    for (const minutes of [undefined, '60', 0, -5, 1.5, 1441, null]) {
      expect((await post('snooze', { key: 'key-00001', dose: 'dose-1', minutes })).status, `${minutes}`).toBe(400)
    }
    for (const body of [{ dose: 'dose-1' }, { key: 'key-00001' }]) expect((await post('skip', body)).status).toBe(400)
    const early = await post('snooze', { key: 'key-00001', dose: 'dose-1', minutes: 60 })
    expect(early.status).toBe(409)
    expect((await row())!.snoozed_until).toBeNull()
    expect((await post('snooze', { key: 'key-00001', dose: 'dose-1', minutes: 180 })).status).toBe(200)
  })

  it('a skip taken back, once', async () => {
    await due(Date.now() - HOUR)
    const before = await row()
    await post('skip', { key: 'key-00001', dose: 'dose-1' })
    const all = await Promise.all([1, 2].map(() => post('undo', { key: 'key-00001' })))
    expect(all.map((r) => r.status)).toEqual([200, 200])
    expect(await row()).toEqual(before)
    expect(await supply()).toBe(5)
  })

  // The cron pushes, on the hour, what is due in that hour and hasn't had its push, and what was put
  // off until then. So a snooze taken back has to leave the dose where one of those still finds it.
  it('a snooze taken back is due as it was, and no reminder is lost', async () => {
    const HOUR_AGO = sqlTime(Date.now() - HOUR)
    const cases: [string, number, string, string | null, 'as was' | 'next hour'][] = [
      ['pushed already: the repeats go on', -HOUR, 'notification_sent_at = ?', HOUR_AGO, 'as was'],
      ['still to come: its push comes', 3 * HOUR, 'notification_sent_at = ?', null, 'as was'],
      ['overdue and never pushed', -3 * HOUR, 'notification_sent_at = ?', null, 'next hour'],
      ['was put off already', -HOUR, 'snoozed_until = ?', sqlTime(Date.now() + HOUR), 'next hour'],
    ]
    for (const [name, offset, assignment, value, expected] of cases) {
      await env.DB.batch([env.DB.prepare('DELETE FROM medications'), env.DB.prepare('DELETE FROM aura_entries')])
      await due(Date.now() + offset)
      await set(assignment, value)
      const before = (await row())!
      expect((await post('snooze', { key: 'key-00001', dose: 'dose-1', minutes: 300 })).status, name).toBe(200)
      expect((await post('undo', { key: 'key-00001' })).status, name).toBe(200)
      const after = (await row())!
      expect(after.notification_sent_at, name).toBe(before.notification_sent_at)
      if (expected === 'as was') expect(after.snoozed_until, name).toBeNull()
      else expect(Date.parse(`${String(after.snoozed_until).replace(' ', 'T')}Z`), name).toBeLessThanOrEqual(Date.now())
      expect((await getDay()).cats[0]!.medicine[0]!.snoozed, name).toBeUndefined()
    }
  })

  it('a reminder sent since the snooze isn\'t sent again after taking it back', async () => {
    await due(Date.now() - HOUR)
    await post('snooze', { key: 'key-00001', dose: 'dose-1', minutes: 1 })
    await set('notification_sent_at = ?', '2026-01-01 00:00:00') // the cron, meanwhile
    expect((await post('undo', { key: 'key-00001' })).status).toBe(200)
    expect(await row()).toMatchObject({ snoozed_until: null, notification_sent_at: '2026-01-01 00:00:00' })
  })

  it('not after somebody changed it, or after ten minutes; and never a measurement', async () => {
    const changed: [string, object, string[]][] = [
      ['skip', {}, ['skipped = 0', "skip_reason = 'dismissed'", "skipped = 0, administered_at = '2026-01-01 08:00:00'"]],
      ['snooze', { minutes: 60 }, ["snoozed_until = '2030-01-01 00:00:00'", "administered_at = '2026-01-01 08:00:00'", 'skipped = 1']],
    ]
    await addMeasurement('luna', 'food', 3, 'scale', Date.now() - HOUR)
    for (const [what, more, states] of changed) {
      for (const state of [...states, 'late']) {
        await env.DB.batch([env.DB.prepare('DELETE FROM medications'), env.DB.prepare('DELETE FROM aura_entries')])
        await due(Date.now() - HOUR)
        await post(what, { key: 'key-00001', dose: 'dose-1', ...more })
        if (state === 'late') await later(601)
        else await set(state)
        const before = await row()
        expect((await post('undo', { key: 'key-00001' })).status, `${what}: ${state}`).toBe(409)
        expect(await row()).toEqual(before)
      }
    }
    expect(await count('SELECT COUNT(*) AS n FROM measurements')).toBe(1)
  })

  it('a dose that was put off can still be given, and taking that back leaves it put off', async () => {
    await due(Date.now() - HOUR)
    await post('snooze', { key: 'key-00001', dose: 'dose-1', minutes: 60 })
    const before = await row()
    const given = await cat(await post('dose', { key: 'key-00002', dose: 'dose-1' }))
    expect(given.medicine[0]!.given).not.toBe('')
    expect(given.medicine[0]!.snoozed).toBeUndefined()
    expect((await post('undo', { key: 'key-00002' })).status).toBe(200)
    expect(await row()).toEqual(before)
    expect(await supply()).toBe(5)
  })
})
