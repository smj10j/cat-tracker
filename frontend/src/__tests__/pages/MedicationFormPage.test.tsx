import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import MedicationFormPage from '../../pages/MedicationFormPage'

// Mock the API module
vi.mock('../../lib/api', () => ({
  getCat: vi.fn(),
  getMedication: vi.fn(),
  createMedication: vi.fn(),
  updateMedication: vi.fn(),
  archiveMedication: vi.fn(),
  setMedicationMute: vi.fn(),
}))

import { getCat, getMedication, createMedication, setMedicationMute } from '../../lib/api'

const mockCat = {
  id: 'cat-1',
  name: 'Simba',
  birthdate: '2020-01-01',
  breed: null,
  coloring: null,
  notes: null,
  photo_url: null,
  sex: null,
  is_neutered: null,
  microchip_id: null,
  household_id: null,
  household_name: null,
  created_at: '2020-01-01T00:00:00Z',
  updated_at: '2020-01-01T00:00:00Z',
} as never

const mockMed = {
  id: 'med-1',
  cat_id: 'cat-1',
  user_id: 'u-1',
  name: 'Methimazole',
  type: 'pill',
  dose: '2.5mg',
  frequency: 'twice_daily',
  frequency_days: null,
  reminder_time: '08:00',
  start_date: '2020-01-01',
  end_date: null,
  doses_total: null,
  notes: null,
  is_active: 1,
  doses_remaining: null,
  refill_alert_threshold: null,
  schedule_mode: 'fixed',
  created_at: '2020-01-01T00:00:00Z',
  updated_at: '2020-01-01T00:00:00Z',
  muted: 0,
  doses: [],
} as never

function renderCreate() {
  return render(
    <MemoryRouter initialEntries={['/cats/cat-1/medications/new']}>
      <Routes>
        <Route path="/cats/:catId/medications/new" element={<MedicationFormPage />} />
        <Route path="/cats/:catId" element={<div>Cat profile</div>} />
      </Routes>
    </MemoryRouter>
  )
}

function renderEdit() {
  return render(
    <MemoryRouter initialEntries={['/medications/med-1/edit']}>
      <Routes>
        <Route path="/medications/:medId/edit" element={<MedicationFormPage />} />
        <Route path="/cats/:catId" element={<div>Cat profile</div>} />
      </Routes>
    </MemoryRouter>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getCat).mockResolvedValue(mockCat)
  vi.mocked(getMedication).mockResolvedValue(mockMed)
  vi.mocked(createMedication).mockResolvedValue({ id: 'med-1', cat_id: 'cat-1' } as never)
  vi.mocked(setMedicationMute).mockResolvedValue({ muted: true })
})

const ready = () => waitFor(() => expect(screen.getByText(/for Simba/)).toBeInTheDocument())
const chooseFrequency = (value: string) =>
  fireEvent.change(screen.getByLabelText('How often'), { target: { value } })
const openMore = () => fireEvent.click(screen.getByRole('button', { name: /more options/i }))
const save = async () => {
  fireEvent.click(screen.getByRole('button', { name: /add care item/i }))
  await waitFor(() => expect(vi.mocked(createMedication)).toHaveBeenCalledTimes(1))
  return vi.mocked(createMedication).mock.calls[0]![0] as Record<string, unknown>
}

describe('MedicationFormPage — schedule mode (under More options)', () => {
  it('a new item shows no advanced options until asked', async () => {
    renderCreate()
    await ready()
    expect(screen.queryByText('After a dose is given')).toBeNull()
    expect(screen.queryByLabelText(/stop date/i)).toBeNull()
    expect(screen.queryByLabelText(/doses in stock/i)).toBeNull()
    expect(screen.queryByLabelText(/course length/i)).toBeNull() // removed: it never affected the schedule

    openMore()
    expect(screen.getByLabelText(/stop date/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/doses in stock/i)).toBeInTheDocument()
  })

  it('offers the after-a-dose choice for every-N-days, defaulting to restart the interval', async () => {
    renderCreate()
    await ready()
    chooseFrequency('custom')
    openMore()

    expect(screen.getByRole('radio', { name: /restart the interval/i })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('radio', { name: /stick to schedule/i })).toHaveAttribute('aria-checked', 'false')
  })

  it('resets to stick-to-schedule when the frequency changes to a calendar one', async () => {
    renderCreate()
    await ready()
    chooseFrequency('custom')
    chooseFrequency('weekly')
    openMore()
    expect(screen.getByRole('radio', { name: /stick to schedule/i })).toHaveAttribute('aria-checked', 'true')
  })

  it('has no after-a-dose choice for monthly, tapering, twice-daily or as-needed', async () => {
    renderCreate()
    await ready()
    openMore()
    for (const f of ['monthly', 'taper', 'twice_daily']) {
      chooseFrequency(f)
      expect(screen.queryByText('After a dose is given'), f).toBeNull()
    }
    chooseFrequency('as_needed')
    expect(screen.queryByRole('button', { name: /more options/i })).toBeNull()
  })

  it('opens More options by itself when the item already uses one', async () => {
    vi.mocked(getMedication).mockResolvedValue({ ...(mockMed as object), doses_remaining: 3 } as never)
    renderEdit()
    expect(await screen.findByLabelText(/doses in stock/i)).toHaveValue(3)
  })
})

describe('MedicationFormPage — monthly on a set day', () => {
  it('defaults to the start date\'s day and says so in plain words', async () => {
    renderCreate()
    await ready()
    expect(screen.getByLabelText('Day of the month')).toHaveValue(String(new Date().getDate()))
    // Picking a start date means that day, until a different day is chosen
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2099-03-14' } })
    expect(screen.getByLabelText('Day of the month')).toHaveValue('14')
    expect(screen.getByTestId('schedule-summary')).toHaveTextContent('On the 14th of every month at 9:00 AM. Starts')

    fireEvent.change(screen.getByLabelText('Day of the month'), { target: { value: '1' } })
    expect(screen.getByTestId('schedule-summary')).toHaveTextContent('On the 1st of every month at 9:00 AM.')
  })

  it('saves the chosen day, pinned to the calendar', async () => {
    renderCreate()
    await ready()
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Revolution' } })
    fireEvent.change(screen.getByLabelText('Day of the month'), { target: { value: '1' } })
    expect(await save()).toMatchObject({ frequency: 'monthly', day_of_month: 1, schedule_mode: 'fixed', schedule_steps: null })
  })

  it('the day picker is only there for monthly', async () => {
    renderCreate()
    await ready()
    chooseFrequency('weekly')
    expect(screen.queryByLabelText('Day of the month')).toBeNull()
    expect(screen.getByTestId('schedule-summary')).toHaveTextContent(/^Every \w+day at 9:00 AM\.$/)
  })

  it('opens an existing 30-day "monthly" item on its start day', async () => {
    vi.mocked(getMedication).mockResolvedValue({ ...(mockMed as object), frequency: 'monthly', start_date: '2020-05-17' } as never)
    renderEdit()
    expect(await screen.findByLabelText('Day of the month')).toHaveValue('17')
  })
})

describe('MedicationFormPage — tapering', () => {
  const fillStep = (n: number, dose: string, every: string, days: string) => {
    fireEvent.change(screen.getAllByLabelText('Amount')[n]!, { target: { value: dose } })
    fireEvent.change(screen.getAllByLabelText('Timing')[n]!, { target: { value: every } })
    fireEvent.change(screen.getAllByLabelText('For how many days')[n]!, { target: { value: days } })
  }

  it('builds 0.5 ml every 12 h for 4 days, then every 24 h for 4 days', async () => {
    renderCreate()
    await ready()
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Prednisolone' } })
    fireEvent.change(screen.getByLabelText(/dose amount/i), { target: { value: '0.5 ml' } })
    chooseFrequency('taper')

    // One step to start, carrying the amount already typed; the plain dose field gives way to the steps
    expect(screen.queryByLabelText(/dose amount/i)).toBeNull()
    expect(screen.getAllByLabelText('Amount')).toHaveLength(1)
    expect(screen.getAllByLabelText('Amount')[0]).toHaveValue('0.5 ml')
    expect(screen.queryByTestId('schedule-summary')).toBeNull() // nothing to say until the step is complete

    fillStep(0, '0.5 ml', '12', '4')
    fireEvent.click(screen.getByRole('button', { name: /add a step/i }))
    // The new step starts from the previous one
    expect(screen.getAllByLabelText('Amount')[1]).toHaveValue('0.5 ml')
    fillStep(1, '0.5 ml', '24', '4')

    expect(screen.getByTestId('schedule-summary')).toHaveTextContent(
      /^0\.5 ml every 12 hours for 4 days, then 0\.5 ml once a day for 4 days\. 12 doses over 8 days, first at 9:00 AM on /,
    )
    expect(screen.getByLabelText('First dose on')).toBeInTheDocument()

    expect(await save()).toMatchObject({
      frequency: 'taper', dose: null, end_date: null, schedule_mode: 'fixed',
      schedule_steps: [{ dose: '0.5 ml', every_hours: 12, days: 4 }, { dose: '0.5 ml', every_hours: 24, days: 4 }],
    })
  })

  it('says which step is incomplete instead of saving', async () => {
    renderCreate()
    await ready()
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Prednisolone' } })
    chooseFrequency('taper')
    fireEvent.click(screen.getByRole('button', { name: /add care item/i }))
    expect(await screen.findByText('Step 1: enter the amount')).toBeInTheDocument()
    expect(vi.mocked(createMedication)).not.toHaveBeenCalled()
  })

  it('a step can be removed, but not the last one', async () => {
    renderCreate()
    await ready()
    chooseFrequency('taper')
    expect(screen.queryByRole('button', { name: /remove step/i })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /add a step/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove step 1' }))
    expect(screen.getAllByLabelText('Amount')).toHaveLength(1)
  })

  it('loads an existing taper into the step list', async () => {
    vi.mocked(getMedication).mockResolvedValue({
      ...(mockMed as object), frequency: 'taper', dose: null,
      schedule_steps: JSON.stringify([{ dose: '0.27 ml', every_hours: 24, days: 7 }, { dose: '0.12 ml', every_hours: 24, days: 10 }]),
    } as never)
    renderEdit()
    await waitFor(() => expect(screen.getAllByLabelText('Amount')).toHaveLength(2))
    expect(screen.getAllByLabelText('Amount').map(el => (el as HTMLInputElement).value)).toEqual(['0.27 ml', '0.12 ml'])
    expect(screen.getAllByLabelText('For how many days').map(el => (el as HTMLInputElement).value)).toEqual(['7', '10'])
  })
})

describe('MedicationFormPage — important items keep reminding', () => {
  it('is off by default and sends nothing surprising', async () => {
    renderCreate()
    await ready()
    const toggle = screen.getByRole('switch', { name: /important/i })
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    expect(screen.queryByLabelText('Remind again every')).toBeNull()
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Weight' } })
    expect(await save()).toMatchObject({ important: false })
  })

  it('offers every 1–24 hours, defaulting to 6, once marked important', async () => {
    renderCreate()
    await ready()
    fireEvent.click(screen.getByRole('switch', { name: /important/i }))
    const picker = screen.getByLabelText('Remind again every') as HTMLSelectElement
    expect(picker).toHaveValue('6')
    expect([...picker.options].map(o => o.value)).toEqual(Array.from({ length: 24 }, (_, i) => String(i + 1)))

    fireEvent.change(picker, { target: { value: '3' } })
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Prednisolone' } })
    expect(await save()).toMatchObject({ important: true, repeat_hours: 3 })
  })

  it('loads the saved setting when editing', async () => {
    vi.mocked(getMedication).mockResolvedValue({ ...(mockMed as object), important: 1, repeat_hours: 12 } as never)
    renderEdit()
    expect(await screen.findByRole('switch', { name: /important/i })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByLabelText('Remind again every')).toHaveValue('12')
  })

  it('has no reminders section for an as-needed item', async () => {
    renderCreate()
    await ready()
    chooseFrequency('as_needed')
    expect(screen.queryByRole('switch', { name: /important/i })).toBeNull()
    expect(screen.getByTestId('schedule-summary')).toHaveTextContent(/No schedule and no reminders/)
  })
})

describe('MedicationFormPage — past start date prompt', () => {
  it('shows the prompt with Yes defaulted when the start date is in the past (create mode)', async () => {
    renderCreate()
    await waitFor(() => expect(screen.getByText(/for Simba/)).toBeInTheDocument())

    expect(screen.queryByText(/start date is in the past/i)).toBeNull()

    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2020-01-01' } })

    expect(screen.getByText(/start date is in the past/i)).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Yes' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('radio', { name: 'No' })).toHaveAttribute('aria-checked', 'false')
  })

  it('hides the prompt when the start date is today', async () => {
    renderCreate()
    await waitFor(() => expect(screen.getByText(/for Simba/)).toBeInTheDocument())
    expect(screen.queryByText(/start date is in the past/i)).toBeNull()
  })

  it('passes first_dose_given to the create payload when answered', async () => {
    renderCreate()
    await waitFor(() => expect(screen.getByText(/for Simba/)).toBeInTheDocument())

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Sub-Q Fluids' } })
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2020-01-01' } })

    fireEvent.click(screen.getByRole('button', { name: /add care item/i }))

    await waitFor(() => expect(vi.mocked(createMedication)).toHaveBeenCalledTimes(1))
    expect(vi.mocked(createMedication)).toHaveBeenCalledWith(
      expect.objectContaining({ first_dose_given: true, start_date: '2020-01-01' })
    )
  })

  it('omits first_dose_given when the start date is today', async () => {
    renderCreate()
    await waitFor(() => expect(screen.getByText(/for Simba/)).toBeInTheDocument())

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Sub-Q Fluids' } })
    fireEvent.click(screen.getByRole('button', { name: /add care item/i }))

    await waitFor(() => expect(vi.mocked(createMedication)).toHaveBeenCalledTimes(1))
    const payload = vi.mocked(createMedication).mock.calls[0]![0] as Record<string, unknown>
    expect('first_dose_given' in payload).toBe(false)
  })
})

describe('MedicationFormPage — mute reminders (edit view)', () => {
  it('does not show the mute toggle when creating a new care item', async () => {
    renderCreate()
    await waitFor(() => expect(screen.getByText(/for Simba/)).toBeInTheDocument())
    expect(screen.queryByRole('switch', { name: /mute reminders for me/i })).toBeNull()
  })

  it('shows the mute toggle initialized from the medication muted state', async () => {
    vi.mocked(getMedication).mockResolvedValue({ ...(mockMed as object), muted: 1 } as never)
    renderEdit()

    const toggle = await screen.findByRole('switch', { name: /mute reminders for me/i })
    expect(toggle).toHaveAttribute('aria-checked', 'true')
  })

  it('toggling mute calls setMedicationMute with the new state', async () => {
    vi.mocked(getMedication).mockResolvedValue({ ...(mockMed as object), muted: 0 } as never)
    renderEdit()

    const toggle = await screen.findByRole('switch', { name: /mute reminders for me/i })
    expect(toggle).toHaveAttribute('aria-checked', 'false')

    fireEvent.click(toggle)

    await waitFor(() =>
      expect(vi.mocked(setMedicationMute)).toHaveBeenCalledWith('med-1', true)
    )
    expect(toggle).toHaveAttribute('aria-checked', 'true')
  })
})
