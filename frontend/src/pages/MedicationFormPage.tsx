import { useEffect, useState, useRef } from 'react'
import { useNavigate, useParams, Link } from 'react-router-dom'
import {
  getCat, getMedication, createMedication, updateMedication, archiveMedication, setMedicationMute,
  type Cat,
} from '../lib/api'
import { useGoBack } from '../hooks/useGoBack'
import { useConfirmDialog } from '../components/ConfirmDialog'
import { usePreferences } from '../contexts/PreferencesContext'
import {
  MEDICATION_PRESETS as PRESETS,
  MEDICATION_PRESET_CATEGORIES as PRESET_CATEGORIES,
  MEDICATION_FREQ_LABELS,
  MEDICATION_TYPE_LABELS,
  formatFrequencyLabel,
  type MedicationPreset,
} from '@shared/lib/medicationPresets'
import {
  CARE_ITEM_DEFAULTS,
  EMPTY_STEP,
  hydrateFromMedication,
  applyPresetToFields,
  validateCareItem,
  buildCareItemPayload,
  changeFrequency,
  changeStartDate,
  describeCareItemSchedule,
  scheduleModeApplies,
  isPastStartDate,
  type CareItemFields,
  type StepFields,
} from '@shared/lib/careItemForm'
import {
  TAPER_INTERVAL_HOURS, TAPER_INTERVAL_LABELS, TAPER_MAX_STEPS,
  REPEAT_HOURS_MIN, REPEAT_HOURS_MAX, isTaper, ordinal,
} from '@shared/lib/schedule'
import { isAsNeeded } from '@shared/lib/constants'
import { formatDate, formatDateShort } from '@shared/lib/preferences'
import { formatDueAt, formatTimeFromParts } from '@shared/lib/formatting'
import type { MedicationDose } from '@shared/lib/types'

const SCHEDULE_MODE_OPTIONS = [
  {
    value: 'fixed',
    title: 'Stick to schedule',
    helper: 'Doses stay on the original calendar — e.g. the 1st of each month.',
  },
  {
    value: 'interval',
    title: 'Restart the interval',
    helper: 'Next dose is due one interval after you mark this one given — right for sub-q fluids.',
  },
]

// Extended labels for web where there's room for longer text
const FREQ_LABELS: Record<string, string> = {
  ...MEDICATION_FREQ_LABELS,
  twice_daily: 'Twice daily (every 12 hours)',
  monthly: 'Monthly (same day each month)',
  custom: 'Every few days (you choose)',
  taper: 'Tapering — the dose or timing changes in steps',
  as_needed: 'As needed (no schedule)',
}

const LABEL = 'block text-xs font-semibold text-ink-mid mb-2 uppercase tracking-wider'
const CARD_STYLE = { background: 'rgba(192,132,252,0.04)', border: '1px solid rgba(192,132,252,0.12)' }

const TYPE_LABELS: Record<string, string> = {
  ...MEDICATION_TYPE_LABELS,
  flea: 'Flea/Tick prevention',
  heartworm: 'Heartworm prevention',
  pill: 'Pill / Oral medication',
  subq_fluids: 'Subcutaneous fluids',
  dental: 'Dental cleaning',
  exam: 'Vet exam / Checkup',
  bloodwork: 'Bloodwork / Lab work',
  surgery: 'Surgery / Procedure',
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function MedicationFormPage() {
  const navigate = useNavigate()
  const { catId, medId } = useParams<{ catId?: string; medId?: string }>()
  const goBack = useGoBack('/')
  const { prefs } = usePreferences()
  const { confirm, confirmDialog } = useConfirmDialog()
  const errorRef = useRef<HTMLDivElement>(null)
  const isEdit = Boolean(medId)

  const [cat, setCat] = useState<Cat | null>(null)
  const [fields, setFields] = useState<CareItemFields>(CARE_ITEM_DEFAULTS)
  const [doses, setDoses] = useState<MedicationDose[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showPresets, setShowPresets] = useState(false)
  const [firstDoseGiven, setFirstDoseGiven] = useState(true)
  // "More options" opens by itself when the item already uses one of them
  const [showMore, setShowMore] = useState(false)
  // Per-caller push mute (PRD-actionable-notifications Phase C), edit view only
  const [muted, setMuted] = useState(false)

  const setField = <K extends keyof CareItemFields>(key: K, value: CareItemFields[K]) =>
    setFields(prev => ({ ...prev, [key]: value }))

  // Destructure for cleaner JSX
  const {
    name, type, dose, frequency, frequencyDays, dayOfMonth, steps,
    reminderTime, startDate, endDate,
    notes, dosesRemaining, refillThreshold, scheduleMode, important, repeatHours,
  } = fields
  const asNeeded = isAsNeeded(frequency)
  const taper = isTaper(frequency)
  // Create-mode only: ask whether the first dose was already given for past start dates
  const showPastStartPrompt = !isEdit && !asNeeded && !taper && isPastStartDate(startDate)

  const setStep = (index: number, patch: Partial<StepFields>) =>
    setFields(prev => ({ ...prev, steps: prev.steps.map((st, i) => (i === index ? { ...st, ...patch } : st)) }))
  const addStep = () =>
    setFields(prev => {
      // A new step starts from the previous one — in a taper usually one thing changes.
      const last = prev.steps[prev.steps.length - 1]
      return { ...prev, steps: [...prev.steps, last ? { ...last, days: '' } : { ...EMPTY_STEP }] }
    })
  const removeStep = (index: number) =>
    setFields(prev => ({ ...prev, steps: prev.steps.filter((_, i) => i !== index) }))

  const summary = describeCareItemSchedule(fields, {
    time: t => formatTimeFromParts(t, prefs),
    date: d => formatDateShort(d, prefs),
  })

  useEffect(() => {
    async function load() {
      setLoading(true)
      try {
        if (isEdit && medId) {
          const med = await getMedication(medId)
          setFields(hydrateFromMedication(med))
          setShowMore(Boolean(
            med.end_date && !isTaper(med.frequency)
            || med.doses_remaining != null || med.refill_alert_threshold != null
            || (med.schedule_mode === 'interval' && med.frequency !== 'custom'),
          ))
          setDoses(med.doses ?? [])
          setMuted(Boolean(med.muted))
          const c = await getCat(med.cat_id)
          setCat(c)
        } else if (catId) {
          const c = await getCat(catId)
          setCat(c)
        }
      } catch (e: unknown) {
        setError((e as Error).message)
      } finally {
        setLoading(false)
      }
    }
    load()
  }, [isEdit, medId, catId])

  function applyPreset(preset: MedicationPreset) {
    setFields(prev => applyPresetToFields(prev, preset))
    setShowPresets(false)
  }

  function showError(msg: string) {
    setError(msg)
    requestAnimationFrame(() => errorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    const resolvedCatId = catId ?? cat?.id
    if (!resolvedCatId) { showError('Cat is required'); return }

    const validationError = validateCareItem(fields)
    if (validationError) { showError(validationError); return }

    const payload = buildCareItemPayload(
      fields,
      resolvedCatId,
      showPastStartPrompt ? firstDoseGiven : undefined,
    )

    setSaving(true)
    setError(null)
    try {
      if (isEdit && medId) {
        await updateMedication(medId, payload)
        const targetCatId = catId ?? cat?.id
        if (targetCatId) navigate(`/cats/${targetCatId}?tab=care`, { replace: true })
        else goBack()
      } else {
        const med = await createMedication(payload)
        navigate(`/cats/${med.cat_id}?tab=care`, { replace: true })
      }
    } catch (e: unknown) {
      showError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  async function toggleMute() {
    if (!medId) return
    const next = !muted
    setMuted(next) // optimistic
    try {
      await setMedicationMute(medId, next)
    } catch (e: unknown) {
      setMuted(!next) // revert
      showError((e as Error).message)
    }
  }

  async function handleArchive() {
    if (!medId) return
    if (!(await confirm({
      title: 'Archive medication',
      message: `Stop tracking ${name}? This will archive the medication schedule.`,
      confirmLabel: 'Archive', danger: true,
    }))) return
    setDeleting(true)
    try {
      await archiveMedication(medId)
      goBack()
    } finally {
      setDeleting(false)
    }
  }

  // Resolved doses (given / skipped / missed), most recent first
  const doseHistory = doses
    .filter(d => d.administered_at || d.skipped === 1 || d.missed === 1)
    .sort((a, b) => b.due_at.localeCompare(a.due_at))
    .slice(0, 10)

  if (loading) {
    return (
      <div className="px-4 pt-6 space-y-4">
        <div className="skeleton h-8 w-40 rounded" />
        <div className="glass-card p-5 space-y-4">
          <div className="skeleton h-5 w-full rounded" />
          <div className="skeleton h-5 w-3/4 rounded" />
          <div className="skeleton h-5 w-1/2 rounded" />
        </div>
      </div>
    )
  }

  const backPath = cat ? `/cats/${cat.id}` : '/'

  return (
    <div className="min-h-screen px-4 pt-6 pb-4">
      {confirmDialog}
      {/* Header */}
      <div className="flex items-center gap-3 mb-8">
        <Link to={backPath} className="text-ink-dim hover:text-ink text-lg leading-none flex items-center justify-center w-9 h-9">←</Link>
        <div>
          <h1 className="font-display text-2xl font-bold text-ink">
            {isEdit ? 'Edit Care Item' : 'Add Care Item'}
          </h1>
          {cat && <p className="text-ink-dim text-sm mt-0.5">for {cat.name}</p>}
        </div>
      </div>

      {error && (
        <div ref={errorRef} className="mb-4 text-rose text-sm p-3 rounded-xl" style={{ background: 'rgba(248,113,113,0.1)' }}>
          {error}
        </div>
      )}

      {/* Preset picker */}
      <div className="mb-4">
        <button
          type="button"
          onClick={() => setShowPresets((v: boolean) => !v)}
          className="w-full py-3.5 rounded-xl text-sm font-semibold text-lavender transition-all"
          style={{ border: '1.5px solid rgba(192,132,252,0.4)', background: 'rgba(192,132,252,0.08)' }}
        >
          📋 {showPresets ? 'Hide presets' : 'Choose a preset medication'}
        </button>
        {showPresets && (
          <div
            className="mt-2 rounded-2xl p-3 space-y-3"
            style={{ background: 'rgba(192,132,252,0.06)', border: '1px solid rgba(192,132,252,0.15)' }}
          >
            {PRESET_CATEGORIES.map(cat => (
              <div key={cat}>
                <p className="text-xs font-bold uppercase tracking-widest text-ink-dim px-3 mb-1">{cat}</p>
                {PRESETS.filter(p => p.category === cat).map(p => (
                  <button
                    key={p.name}
                    type="button"
                    onClick={() => applyPreset(p)}
                    className="w-full text-left px-3 py-2.5 rounded-xl text-sm text-ink transition-all hover:bg-lavender-glow min-h-[44px]"
                  >
                    <span className="font-semibold">{p.name}</span>
                    <span className="text-ink-dim ml-2">
                      {p.notes ?? (TYPE_LABELS[p.type] ?? p.type)}
                      {' · '}
                      {formatFrequencyLabel(p.frequency, p.frequency_days)}
                    </span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>

      <form onSubmit={handleSave} className="space-y-5">
        {/* 1. What */}
        <div className="rounded-2xl p-5 space-y-5" style={CARD_STYLE}>
          <h2 className="text-xs font-bold uppercase tracking-widest text-ink-mid">What</h2>

          <div>
            <label htmlFor="med-name" className={LABEL}>Name</label>
            <input
              id="med-name" value={name} onChange={e => setField("name", e.target.value)}
              placeholder="e.g. Revolution Plus" maxLength={200}
              className="input-dark w-full px-3 py-2.5 text-sm" required
            />
          </div>

          <div>
            <label htmlFor="med-type" className={LABEL}>Type</label>
            <select id="med-type" value={type} onChange={e => setField("type", e.target.value)} className="input-dark w-full px-3 py-2.5 text-sm">
              {Object.entries(TYPE_LABELS).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="med-notes" className={LABEL}>
              {asNeeded ? 'When to give' : 'Notes'}
            </label>
            <input
              id="med-notes" value={notes} onChange={e => setField("notes", e.target.value)}
              placeholder={asNeeded ? "e.g. If hiding or refusing food" : "e.g. Give with food"} maxLength={1000}
              className="input-dark w-full px-3 py-2.5 text-sm"
            />
            {asNeeded && (
              <p className="text-xs text-ink-dim mt-1.5">
                Shown to sitters as the trigger for giving this medication.
              </p>
            )}
          </div>
        </div>

        {/* 2. Schedule — one choice, then only what that choice needs */}
        <div className="rounded-2xl p-5 space-y-5" style={CARD_STYLE}>
          <h2 className="text-xs font-bold uppercase tracking-widest text-ink-mid">Schedule</h2>

          <div>
            <label htmlFor="med-frequency" className={LABEL}>How often</label>
            <select
              id="med-frequency" value={frequency}
              onChange={e => setFields(prev => changeFrequency(prev, e.target.value))}
              className="input-dark w-full px-3 py-2.5 text-sm"
            >
              {Object.entries(FREQ_LABELS).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </select>
          </div>

          {frequency === 'monthly' && (
            <div>
              <label htmlFor="med-day-of-month" className={LABEL}>Day of the month</label>
              <select
                id="med-day-of-month" value={dayOfMonth} onChange={e => setField("dayOfMonth", e.target.value)}
                className="input-dark w-full px-3 py-2.5 text-sm"
              >
                {Array.from({ length: 31 }, (_, i) => i + 1).map(d => (
                  <option key={d} value={String(d)}>
                    {ordinal(d)}{d >= 29 ? ' (or the last day of a shorter month)' : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          {frequency === 'custom' && (
            <div>
              <label htmlFor="med-freq-days" className={LABEL}>Days between doses</label>
              <input
                id="med-freq-days" type="number" inputMode="numeric" min="1" max="3650"
                value={frequencyDays} onChange={e => setField("frequencyDays", e.target.value)}
                className="input-dark w-full px-3 py-2.5 text-sm"
              />
            </div>
          )}

          {taper ? (
            <div>
              <span className={LABEL}>Steps</span>
              <p className="text-xs text-ink-dim -mt-1 mb-3">
                Enter the course as prescribed, one step per change. Each step follows the one before it.
              </p>
              <ol className="space-y-3">
                {steps.map((st, i) => (
                  <li
                    key={i} className="rounded-xl p-3"
                    style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid var(--color-rim)' }}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-bold text-lavender">Step {i + 1}{i > 0 ? ' — then' : ''}</span>
                      {steps.length > 1 && (
                        <button
                          type="button" onClick={() => removeStep(i)} aria-label={`Remove step ${i + 1}`}
                          className="text-xs text-ink-dim hover:text-rose px-2 min-h-[32px]"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="col-span-2">
                        <label htmlFor={`step-dose-${i}`} className="block text-xs text-ink-dim mb-1">Amount</label>
                        <input
                          id={`step-dose-${i}`} value={st.dose} onChange={e => setStep(i, { dose: e.target.value })}
                          placeholder="e.g. 0.5 ml" maxLength={100}
                          className="input-dark w-full px-3 py-2.5 text-sm"
                        />
                      </div>
                      <div>
                        <label htmlFor={`step-every-${i}`} className="block text-xs text-ink-dim mb-1">Timing</label>
                        <select
                          id={`step-every-${i}`} value={st.everyHours} onChange={e => setStep(i, { everyHours: e.target.value })}
                          className="input-dark w-full px-3 py-2.5 text-sm"
                        >
                          {TAPER_INTERVAL_HOURS.map(h => (
                            <option key={h} value={String(h)}>{TAPER_INTERVAL_LABELS[h]}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label htmlFor={`step-days-${i}`} className="block text-xs text-ink-dim mb-1">For how many days</label>
                        <input
                          id={`step-days-${i}`} type="number" inputMode="numeric" min="1" max="365"
                          value={st.days} onChange={e => setStep(i, { days: e.target.value })}
                          placeholder="e.g. 4"
                          className="input-dark w-full px-3 py-2.5 text-sm"
                        />
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
              {steps.length < TAPER_MAX_STEPS && (
                <button
                  type="button" onClick={addStep}
                  className="mt-3 w-full py-2.5 rounded-xl text-sm font-semibold text-lavender min-h-[44px]"
                  style={{ border: '1.5px dashed rgba(192,132,252,0.4)' }}
                >
                  + Add a step
                </button>
              )}
            </div>
          ) : (
            <div>
              <label htmlFor="med-dose" className={LABEL}>
                Dose amount <span className="font-normal normal-case text-ink-dim">(optional)</span>
              </label>
              <input
                id="med-dose" value={dose} onChange={e => setField("dose", e.target.value)}
                placeholder="e.g. 2.5mg or 1 tube" maxLength={100}
                className="input-dark w-full px-3 py-2.5 text-sm"
              />
            </div>
          )}

          {!asNeeded && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="med-start-date" className={LABEL}>{taper ? 'First dose on' : 'Start date'}</label>
                  <input
                    id="med-start-date" type="date" value={startDate}
                    onChange={e => setFields(prev => changeStartDate(prev, e.target.value))}
                    className="input-dark w-full px-3 py-2.5 text-sm" required
                  />
                </div>
                <div>
                  <label htmlFor="med-reminder-time" className={LABEL}>{taper ? 'At' : 'Reminder time'}</label>
                  <select
                    id="med-reminder-time" value={reminderTime} onChange={e => setField("reminderTime", e.target.value)}
                    className="input-dark w-full px-3 py-2.5 text-sm"
                  >
                    {Array.from({ length: 24 }, (_, i) => {
                      const v = `${String(i).padStart(2, '0')}:00`
                      return <option key={v} value={v}>{formatTimeFromParts(v, prefs)}</option>
                    })}
                  </select>
                </div>
              </div>

              {showPastStartPrompt && (
                <div
                  className="rounded-xl p-3 space-y-2.5"
                  style={{ background: 'rgba(244,200,73,0.08)', border: '1px solid rgba(244,200,73,0.25)' }}
                >
                  <p className="text-xs text-ink-mid">
                    The start date is in the past. Did you already give the first dose on {formatDate(startDate, prefs)}?
                  </p>
                  <div className="flex gap-2" role="radiogroup" aria-label="First dose already given">
                    {[{ v: true, l: 'Yes' }, { v: false, l: 'No' }].map(({ v, l }) => {
                      const active = firstDoseGiven === v
                      return (
                        <button
                          key={l} type="button" role="radio" aria-checked={active}
                          onClick={() => setFirstDoseGiven(v)}
                          className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-all ${active ? 'text-lavender' : 'text-ink-dim'}`}
                          style={{
                            background: active ? 'rgba(192,132,252,0.15)' : 'rgba(255,255,255,0.04)',
                            border: active ? '1px solid rgba(192,132,252,0.4)' : '1px solid var(--color-rim)',
                          }}
                        >
                          {l}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
            </>
          )}

          {summary && (
            <p
              className="text-sm text-ink rounded-xl px-3 py-2.5" role="status" data-testid="schedule-summary"
              style={{ background: 'rgba(192,132,252,0.08)', border: '1px solid rgba(192,132,252,0.18)' }}
            >
              {summary}
            </p>
          )}
        </div>

        {/* 3. Reminders */}
        {!asNeeded && (
          <div className="rounded-2xl p-5 space-y-4" style={CARD_STYLE}>
            <h2 className="text-xs font-bold uppercase tracking-widest text-ink-mid">Reminders</h2>

            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-ink">Important — keep reminding me</p>
                <p className="text-xs text-ink-dim mt-0.5">
                  If a dose isn't marked given or skipped, the reminder repeats until it is. Leave off for things like weigh-ins.
                </p>
              </div>
              <button
                type="button" role="switch" aria-checked={important} aria-label="Important — keep reminding me"
                onClick={() => setField("important", !important)}
                className="relative w-12 h-7 rounded-full transition-all shrink-0"
                style={{ background: important ? 'var(--color-brand)' : 'rgba(255,255,255,0.12)' }}
              >
                <span
                  className="absolute top-1 w-5 h-5 rounded-full transition-all"
                  style={{ left: important ? 'calc(100% - 24px)' : '4px', background: '#fff' }}
                />
              </button>
            </div>

            {important && (
              <div>
                <label htmlFor="med-repeat-hours" className={LABEL}>Remind again every</label>
                <select
                  id="med-repeat-hours" value={repeatHours} onChange={e => setField("repeatHours", e.target.value)}
                  className="input-dark w-full px-3 py-2.5 text-sm"
                >
                  {Array.from({ length: REPEAT_HOURS_MAX - REPEAT_HOURS_MIN + 1 }, (_, i) => i + REPEAT_HOURS_MIN).map(h => (
                    <option key={h} value={String(h)}>{h === 1 ? '1 hour' : `${h} hours`}</option>
                  ))}
                </select>
                <p className="text-xs text-ink-dim mt-1.5">
                  Snoozing pauses the repeats; quiet hours hold them until morning.
                </p>
              </div>
            )}

            {isEdit && (
              <div className="flex items-center justify-between gap-4 pt-4" style={{ borderTop: '1px solid var(--color-rim)' }}>
                <div>
                  <p className="text-sm font-medium text-ink">Mute reminders for me</p>
                  <p className="text-xs text-ink-dim mt-0.5">
                    Silences this item's reminders for you only — the schedule and other members are unaffected.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={muted}
                  aria-label="Mute reminders for me"
                  onClick={toggleMute}
                  className="relative w-12 h-7 rounded-full transition-all shrink-0"
                  style={{ background: muted ? 'var(--color-brand)' : 'rgba(255,255,255,0.12)' }}
                >
                  <span
                    className="absolute top-1 w-5 h-5 rounded-full transition-all"
                    style={{ left: muted ? 'calc(100% - 24px)' : '4px', background: '#fff' }}
                  />
                </button>
              </div>
            )}
          </div>
        )}

        {/* 4. More options — collapsed unless the item already uses one */}
        {!asNeeded && (
          <div className="rounded-2xl" style={CARD_STYLE}>
            <button
              type="button" onClick={() => setShowMore(v => !v)} aria-expanded={showMore}
              className="w-full flex items-center justify-between px-5 py-4 text-left min-h-[44px]"
            >
              <span>
                <span className="block text-xs font-bold uppercase tracking-widest text-ink-mid">More options</span>
                {!showMore && (
                  <span className="block text-xs text-ink-dim mt-1">
                    {taper ? 'Stock tracking' : 'Stop date, stock tracking, what happens after a dose'}
                  </span>
                )}
              </span>
              <span className="text-ink-dim text-sm" aria-hidden="true">{showMore ? '▲' : '▼'}</span>
            </button>

            {showMore && (
              <div className="px-5 pb-5 space-y-5">
                {scheduleModeApplies(frequency) && (
                  <div role="radiogroup" aria-label="After a dose is given">
                    <span className={LABEL}>After a dose is given</span>
                    <div className="space-y-2">
                      {SCHEDULE_MODE_OPTIONS.map(opt => {
                        const active = scheduleMode === opt.value
                        return (
                          <button
                            key={opt.value} type="button" role="radio" aria-checked={active}
                            onClick={() => setField("scheduleMode", opt.value)}
                            className="w-full text-left px-3 py-2.5 rounded-xl transition-all"
                            style={{
                              background: active ? 'rgba(192,132,252,0.12)' : 'rgba(255,255,255,0.03)',
                              border: active ? '1.5px solid rgba(192,132,252,0.5)' : '1px solid var(--color-rim)',
                            }}
                          >
                            <span className={`block text-sm font-semibold ${active ? 'text-lavender' : 'text-ink'}`}>{opt.title}</span>
                            <span className="block text-xs text-ink-dim mt-0.5">{opt.helper}</span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}

                {!taper && (
                  <div>
                    <label htmlFor="med-end-date" className={LABEL}>
                      Stop date <span className="font-normal normal-case text-ink-dim">(leave blank for ongoing)</span>
                    </label>
                    <input
                      id="med-end-date" type="date" value={endDate} onChange={e => setField("endDate", e.target.value)}
                      className="input-dark w-full px-3 py-2.5 text-sm"
                    />
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="med-doses-remaining" className={LABEL}>Doses in stock</label>
                    <input
                      id="med-doses-remaining" type="number" inputMode="numeric" min="0" value={dosesRemaining}
                      onChange={e => setField("dosesRemaining", e.target.value)}
                      placeholder="e.g. 3"
                      className="input-dark w-full px-3 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="med-refill-threshold" className={LABEL}>Refill alert at</label>
                    <input
                      id="med-refill-threshold" type="number" inputMode="numeric" min="1" value={refillThreshold}
                      onChange={e => setField("refillThreshold", e.target.value)}
                      placeholder="e.g. 2"
                      className="input-dark w-full px-3 py-2.5 text-sm"
                    />
                  </div>
                </div>
                <p className="text-xs text-ink-dim -mt-2">
                  Each dose marked given takes one from stock; you're alerted when it falls to the refill number.
                </p>
              </div>
            )}
          </div>
        )}

        {isEdit && doseHistory.length > 0 && (
          <div
            className="rounded-2xl p-5 space-y-3"
            style={{ background: 'rgba(192,132,252,0.04)', border: '1px solid rgba(192,132,252,0.12)' }}
          >
            <h2 className="text-xs font-bold uppercase tracking-widest text-ink-mid">Dose history</h2>
            <div className="space-y-2">
              {doseHistory.map(d => {
                const status = d.administered_at
                  ? { label: 'Given', color: 'var(--color-health-jade)' }
                  : d.skipped === 1
                  ? { label: 'Skipped', color: 'var(--color-ink-dim)' }
                  : { label: 'Missed', color: 'var(--color-ink-dim)' }
                return (
                  <div key={d.id} className="flex items-center justify-between gap-3 py-1">
                    <span className="text-xs text-ink-mid">
                      {formatDueAt(d.due_at, prefs)}{d.dose_amount ? ` · ${d.dose_amount}` : ''}
                    </span>
                    <span className="text-xs font-semibold" style={{ color: status.color }}>{status.label}</span>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        <button
          type="submit" disabled={saving || deleting}
          className="btn-primary w-full py-3 text-sm font-semibold"
        >
          {saving ? 'Saving…' : isEdit ? 'Save Changes' : 'Add Care Item'}
        </button>

        {isEdit && (
          <button
            type="button" onClick={handleArchive} disabled={saving || deleting}
            className="w-full py-3 rounded-2xl text-sm font-semibold transition-all"
            style={{ color: 'var(--color-health-rose)', background: 'rgba(248,113,113,0.08)', border: '1px solid rgba(248,113,113,0.2)' }}
          >
            {deleting ? 'Archiving…' : 'Archive medication'}
          </button>
        )}
      </form>
    </div>
  )
}
