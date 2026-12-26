import { useEffect, useState, useRef } from 'react';
import {
  View,
  Text,
  Pressable,
  ScrollView,
  TextInput,
  Alert,
  Platform,
  ActivityIndicator,
  KeyboardAvoidingView,
  Switch,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import DateTimePicker from '@react-native-community/datetimepicker';
import { api, CARE_TYPE_ICONS } from '../../../lib/api';
import type { Cat, Medication, MedicationDose } from '../../../lib/api';
import { useThemeColors, useThemeMode } from '../../../hooks/useThemeColors';
import { useResponsiveLayout } from '../../../hooks/useResponsiveLayout';
import { ResponsiveContainer } from '../../../components/ResponsiveContainer';
import { usePreferences } from '../../../contexts/PreferencesContext';
import { formatHour, formatDueAt, formatTimeFromParts } from '@shared/lib/formatting';
import { formatDate as formatDisplayDate, formatDateShort } from '@shared/lib/preferences';
import {
  MEDICATION_PRESETS as PRESETS,
  MEDICATION_PRESET_CATEGORIES as PRESET_CATEGORIES,
  MEDICATION_FREQ_LABELS,
  MEDICATION_TYPE_LABELS,
  formatFrequencyLabel,
  type MedicationPreset,
} from '@shared/lib/medicationPresets';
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
} from '@shared/lib/careItemForm';
import {
  TAPER_INTERVAL_HOURS, TAPER_INTERVAL_LABELS, TAPER_MAX_STEPS,
  REPEAT_HOURS_MIN, REPEAT_HOURS_MAX, isTaper,
} from '@shared/lib/schedule';
import { isAsNeeded } from '@shared/lib/constants';
import { parseDate, formatDateStr as formatDate } from '../../../lib/dateHelpers';

const FREQ_OPTIONS = Object.entries(MEDICATION_FREQ_LABELS).map(([value, label]) => ({ value, label }));
const TYPE_OPTIONS = Object.entries(MEDICATION_TYPE_LABELS).map(([value, label]) => ({ value, label }));
const STEP_INTERVAL_OPTIONS = TAPER_INTERVAL_HOURS.map((h) => ({ value: String(h), label: TAPER_INTERVAL_LABELS[h] ?? `${h} h` }));
const REPEAT_HOUR_OPTIONS = Array.from({ length: REPEAT_HOURS_MAX - REPEAT_HOURS_MIN + 1 }, (_, i) => i + REPEAT_HOURS_MIN);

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
];

export default function CareItemScreen() {
  const colors = useThemeColors();
  const { rv } = useResponsiveLayout();
  const { prefs } = usePreferences();
  const { id, medId } = useLocalSearchParams<{ id: string; medId?: string }>();
  const router = useRouter();
  const scrollRef = useRef<ScrollView>(null);
  const isEdit = Boolean(medId);

  const [cat, setCat] = useState<Cat | null>(null);
  const [fields, setFields] = useState<CareItemFields>(CARE_ITEM_DEFAULTS);
  const [doses, setDoses] = useState<MedicationDose[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPresets, setShowPresets] = useState(false);
  const [firstDoseGiven, setFirstDoseGiven] = useState(true);
  // "More options" opens by itself when the item already uses one of them
  const [showMore, setShowMore] = useState(false);

  // Per-user push mute (PRD-actionable-notifications Phase C) — edit mode only
  const [muted, setMuted] = useState(false);
  const [savingMute, setSavingMute] = useState(false);

  // Date/time picker state
  const [showStartPicker, setShowStartPicker] = useState(false);
  const [showEndPicker, setShowEndPicker] = useState(false);
  const [showTimePicker, setShowTimePicker] = useState(false);
  const timePickerRef = useRef<ScrollView>(null);

  // Convenience field accessors
  const setField = <K extends keyof CareItemFields>(key: K, value: CareItemFields[K]) =>
    setFields(prev => ({ ...prev, [key]: value }));

  useEffect(() => {
    async function load() {
      setLoading(true);
      try {
        if (isEdit && medId) {
          const med = await api.getMedication(medId);
          setFields(hydrateFromMedication(med));
          setShowMore(Boolean(
            (med.end_date && !isTaper(med.frequency))
            || med.doses_remaining != null || med.refill_alert_threshold != null
            || (med.schedule_mode === 'interval' && med.frequency !== 'custom'),
          ));
          setMuted(med.muted === 1);
          setDoses(med.doses ?? []);
          const c = await api.getCat(med.cat_id);
          setCat(c);
        } else if (id) {
          const c = await api.getCat(id);
          setCat(c);
        }
      } catch (e: unknown) {
        showError((e as Error).message);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [id, medId, isEdit]);

  function showError(msg: string) {
    setError(msg);
    scrollRef.current?.scrollTo({ y: 0, animated: true });
    if (Platform.OS !== 'web') {
      Alert.alert('Error', msg);
    }
  }

  function applyPreset(preset: MedicationPreset) {
    setFields(prev => applyPresetToFields(prev, preset));
    setShowPresets(false);
  }

  const asNeeded = isAsNeeded(fields.frequency);
  const taper = isTaper(fields.frequency);
  // Create-mode only: ask whether the first dose was already given for past start dates
  const showPastStartPrompt = !isEdit && !asNeeded && !taper && isPastStartDate(fields.startDate);

  const setStep = (index: number, patch: Partial<StepFields>) =>
    setFields(prev => ({ ...prev, steps: prev.steps.map((st, i) => (i === index ? { ...st, ...patch } : st)) }));
  const addStep = () =>
    setFields(prev => {
      // A new step starts from the previous one — in a taper usually one thing changes.
      const last = prev.steps[prev.steps.length - 1];
      return { ...prev, steps: [...prev.steps, last ? { ...last, days: '' } : { ...EMPTY_STEP }] };
    });
  const removeStep = (index: number) =>
    setFields(prev => ({ ...prev, steps: prev.steps.filter((_, i) => i !== index) }));

  const summary = describeCareItemSchedule(fields, {
    time: (t) => formatTimeFromParts(t, prefs),
    date: (d) => formatDateShort(d, prefs),
  });

  // Resolved doses (given / skipped / missed), most recent first
  const doseHistory = doses
    .filter((d) => d.administered_at || d.skipped === 1 || d.missed === 1)
    .sort((a, b) => b.due_at.localeCompare(a.due_at))
    .slice(0, 10);

  async function handleSave() {
    const catId = id;
    if (!catId) { showError('Cat is required'); return; }

    const validationError = validateCareItem(fields);
    if (validationError) { showError(validationError); return; }

    const payload = buildCareItemPayload(
      fields,
      catId,
      showPastStartPrompt ? firstDoseGiven : undefined,
    );

    setSaving(true);
    setError(null);
    try {
      if (isEdit && medId) {
        await api.updateMedication(medId, payload);
      } else {
        await api.createMedication(payload);
      }
      router.replace(`/cats/${catId}?tab=care` as never);
    } catch (e: unknown) {
      showError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  function handleArchive() {
    if (!medId) return;
    if (Platform.OS === 'web') {
      if (confirm(`Stop tracking ${fields.name}?`)) {
        doArchive();
      }
      return;
    }
    Alert.alert('Archive Care Item', `Stop tracking ${fields.name}? This will archive the schedule.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Archive', style: 'destructive', onPress: doArchive },
    ]);
  }

  async function toggleMute(next: boolean) {
    if (!medId) return;
    setMuted(next); // reflect immediately
    setSavingMute(true);
    try {
      await api.setMedicationMute(medId, next);
    } catch (e: unknown) {
      setMuted(!next); // revert on failure
      showError((e as Error).message);
    } finally {
      setSavingMute(false);
    }
  }

  async function doArchive() {
    if (!medId) return;
    setArchiving(true);
    try {
      await api.archiveMedication(medId);
      router.back();
    } catch (e: unknown) {
      showError((e as Error).message);
    } finally {
      setArchiving(false);
    }
  }

  if (loading) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.night, justifyContent: 'center', alignItems: 'center' }} edges={['top']}>
        <ActivityIndicator color={colors.lavender} size="large" />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.night }} edges={['top']}>
      {/* Header */}
      <View style={{
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderBottomWidth: 1,
        borderBottomColor: colors.rim,
      }}>
        <Pressable
          onPress={() => router.back()}
          style={{ paddingVertical: 8, paddingRight: 12 }}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Text style={{ color: colors.lavender, fontSize: 15, fontWeight: '600' }}>{'\u2190'} Back</Text>
        </Pressable>
        <View style={{ flex: 1, marginLeft: 4 }}>
          <Text style={{ color: colors.ink, fontSize: 18, fontWeight: '700' }}>
            {isEdit ? 'Edit Care Item' : 'Add Care Item'}
          </Text>
          {cat && (
            <Text style={{ color: colors.inkDim, fontSize: 13, marginTop: 2 }}>
              for {cat?.name}
            </Text>
          )}
        </View>
      </View>

      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: 40 }}
        keyboardShouldPersistTaps="handled"
      >
        <ResponsiveContainer style={{ paddingTop: 16 }}>
        {error && (
          <View style={{
            padding: 12,
            borderRadius: 12,
            backgroundColor: 'rgba(248,113,113,0.15)',
            borderWidth: 1.5,
            borderColor: 'rgba(248,113,113,0.4)',
            marginBottom: 16,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
          }}>
            <Text style={{ fontSize: 16 }}>{'\u26A0\uFE0F'}</Text>
            <Text style={{ color: colors.rose, fontSize: 14, fontWeight: '600', flex: 1 }}>{error}</Text>
          </View>
        )}

        {/* Preset picker — shown by default when adding */}
        {!isEdit && (
          <View style={{ marginBottom: 16 }}>
            <Pressable
              onPress={() => setShowPresets((v) => !v)}
              style={{
                paddingVertical: 14,
                paddingHorizontal: 20,
                borderRadius: 14,
                borderWidth: 1.5,
                borderColor: colors.lavender,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                backgroundColor: 'rgba(192,132,252,0.12)',
              }}
            >
              <Text style={{ fontSize: 16 }}>{'\uD83D\uDCCB'}</Text>
              <Text style={{ color: colors.lavender, fontSize: 15, fontWeight: '700' }}>
                {showPresets ? 'Hide common medications' : 'Start from a common medication'}
              </Text>
            </Pressable>

            {showPresets && (
              <View style={{
                marginTop: 8,
                borderRadius: 16,
                padding: 12,
                backgroundColor: colors.surface,
                borderWidth: 1,
                borderColor: colors.rim,
              }}>
                {PRESET_CATEGORIES.map((cat) => {
                  const items = PRESETS.filter((p) => p.category === cat);
                  if (items.length === 0) return null;
                  return (
                    <View key={cat} style={{ marginBottom: 12 }}>
                      <Text style={{
                        fontSize: 11,
                        fontWeight: '700',
                        color: colors.inkDim,
                        textTransform: 'uppercase',
                        letterSpacing: 1,
                        marginBottom: 6,
                        marginLeft: 4,
                      }}>
                        {cat}
                      </Text>
                      {items.map((p) => (
                        <Pressable
                          key={p.name}
                          onPress={() => applyPreset(p)}
                          style={{
                            paddingHorizontal: 12,
                            paddingVertical: 10,
                            borderRadius: 10,
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 10,
                            minHeight: 44,
                          }}
                        >
                          <Text style={{ fontSize: 18, width: 28, textAlign: 'center' }}>
                            {CARE_TYPE_ICONS[p.type] ?? '\uD83D\uDCC5'}
                          </Text>
                          <View style={{ flex: 1 }}>
                            <Text style={{ color: colors.ink, fontSize: 14, fontWeight: '600' }}>
                              {p.name}
                            </Text>
                            <Text style={{ color: colors.inkDim, fontSize: 12, marginTop: 1 }}>
                              {formatFrequencyLabel(p.frequency, p.frequency_days)}
                              {p.notes ? ` · ${p.notes}` : ''}
                            </Text>
                          </View>
                        </Pressable>
                      ))}
                    </View>
                  );
                })}
              </View>
            )}
          </View>
        )}

        {/* 1. What */}
        <SectionCard title="What">
          <FieldLabel label="Name" />
          <StyledInput
            value={fields.name}
            onChangeText={v => setField("name", v)}
            placeholder="e.g. Revolution Plus"
            maxLength={200}
          />

          <FieldLabel label="Type" />
          <PillPicker
            options={TYPE_OPTIONS}
            value={fields.type}
            onChange={v => setField("type", v)}
          />

          <FieldLabel label={asNeeded ? "When to give" : "Notes"} />
          <StyledInput
            value={fields.notes}
            onChangeText={v => setField("notes", v)}
            placeholder={asNeeded ? "e.g. If hiding or refusing food" : "e.g. Give with food"}
            maxLength={1000}
            multiline
          />
        </SectionCard>

        {/* 2. Schedule — one choice, then only what that choice needs */}
        <SectionCard title="Schedule">
          <FieldLabel label="How often" />
          <PillPicker
            options={FREQ_OPTIONS}
            value={fields.frequency}
            onChange={v => setFields(prev => changeFrequency(prev, v))}
          />

          {fields.frequency === 'monthly' && (
            <>
              <FieldLabel label="Day of the month" />
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {Array.from({ length: 31 }, (_, i) => String(i + 1)).map((d) => {
                  const active = fields.dayOfMonth === d;
                  return (
                    <Pressable
                      key={d}
                      onPress={() => setField("dayOfMonth", d)}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: active }}
                      accessibilityLabel={`Day ${d}`}
                      style={{
                        width: 40, height: 40, borderRadius: 10,
                        alignItems: 'center', justifyContent: 'center',
                        backgroundColor: active ? colors.brand : colors.surface,
                        borderWidth: 1, borderColor: active ? colors.brand : colors.rim,
                      }}
                    >
                      <Text style={{ fontSize: 14, fontWeight: active ? '700' : '500', color: active ? colors.brandOn : colors.ink }}>
                        {d}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </>
          )}

          {fields.frequency === 'custom' && (
            <>
              <FieldLabel label="Days between doses" />
              <StyledInput
                value={fields.frequencyDays}
                onChangeText={v => setField("frequencyDays", v)}
                keyboardType="number-pad"
                placeholder="e.g. 3"
              />
            </>
          )}

          {taper ? (
            <>
              <FieldLabel label="Steps" />
              <Text style={{ fontSize: 12, color: colors.inkDim, marginTop: -6 }}>
                Enter the course as prescribed, one step per change. Each step follows the one before it.
              </Text>
              {fields.steps.map((st, i) => (
                <View
                  key={i}
                  style={{
                    borderRadius: 12, padding: 12, gap: 10,
                    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.rim,
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                    <Text style={{ fontSize: 12, fontWeight: '700', color: colors.lavender }}>
                      Step {i + 1}{i > 0 ? ' — then' : ''}
                    </Text>
                    {fields.steps.length > 1 && (
                      <Pressable
                        onPress={() => removeStep(i)}
                        accessibilityLabel={`Remove step ${i + 1}`}
                        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                      >
                        <Text style={{ fontSize: 12, color: colors.inkDim }}>Remove</Text>
                      </Pressable>
                    )}
                  </View>
                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <View style={{ flex: 2, gap: 6 }}>
                      <FieldLabel label="Amount" />
                      <StyledInput
                        value={st.dose}
                        onChangeText={v => setStep(i, { dose: v })}
                        placeholder="e.g. 0.5 ml"
                        maxLength={100}
                      />
                    </View>
                    <View style={{ flex: 1, gap: 6 }}>
                      <FieldLabel label="Days" />
                      <StyledInput
                        value={st.days}
                        onChangeText={v => setStep(i, { days: v })}
                        keyboardType="number-pad"
                        placeholder="e.g. 4"
                      />
                    </View>
                  </View>
                  <FieldLabel label="Timing" />
                  <PillPicker
                    options={STEP_INTERVAL_OPTIONS}
                    value={st.everyHours}
                    onChange={v => setStep(i, { everyHours: v })}
                  />
                </View>
              ))}
              {fields.steps.length < TAPER_MAX_STEPS && (
                <Pressable
                  onPress={addStep}
                  style={{
                    paddingVertical: 12, borderRadius: 12, alignItems: 'center', minHeight: 44, justifyContent: 'center',
                    borderWidth: 1.5, borderStyle: 'dashed', borderColor: colors.lavender,
                  }}
                >
                  <Text style={{ color: colors.lavender, fontSize: 14, fontWeight: '600' }}>+ Add a step</Text>
                </Pressable>
              )}
            </>
          ) : (
            <>
              <FieldLabel label="Dose amount (optional)" />
              <StyledInput
                value={fields.dose}
                onChangeText={v => setField("dose", v)}
                placeholder="e.g. 2.5mg or 1 tube"
                maxLength={100}
              />
            </>
          )}

          {!asNeeded && (
          <>
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <View style={{ flex: 1, gap: 6 }}>
              <FieldLabel label={taper ? "First dose on" : "Start date"} />
              <DatePickerField
                value={fields.startDate}
                onChange={v => setFields(prev => changeStartDate(prev, v))}
                show={showStartPicker}
                onToggle={() => setShowStartPicker((v) => !v)}
              />
            </View>
            <View style={{ flex: 1, gap: 6 }}>
              <FieldLabel label={taper ? "At" : "Reminder time"} />
              <Pressable
                onPress={() => setShowTimePicker((v) => !v)}
                style={{
                  backgroundColor: colors.surface,
                  borderWidth: 1,
                  borderColor: showTimePicker ? colors.lavender : colors.rim,
                  borderRadius: 10,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  minHeight: 44,
                  justifyContent: 'center',
                }}
              >
                <Text style={{ color: colors.ink, fontSize: 14 }}>
                  {formatHour(parseInt(fields.reminderTime.split(':')[0] ?? '9', 10), prefs)}
                </Text>
              </Pressable>
            </View>
          </View>
          {showTimePicker && (
            <ScrollView
              ref={timePickerRef}
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 4, paddingVertical: 8 }}
              onLayout={() => {
                const selectedHour = parseInt(fields.reminderTime.split(':')[0] ?? '9', 10);
                const pillWidth = 58;
                const offset = Math.max(0, selectedHour * pillWidth - 100);
                timePickerRef.current?.scrollTo({ x: offset, animated: false });
              }}
            >
              {Array.from({ length: 24 }, (_, i) => {
                const val = `${String(i).padStart(2, '0')}:00`;
                const active = fields.reminderTime === val;
                return (
                  <Pressable
                    key={i}
                    onPress={() => { setField("reminderTime", val); setShowTimePicker(false); }}
                    style={{
                      paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10,
                      minHeight: 36, alignItems: 'center', justifyContent: 'center',
                      backgroundColor: active ? 'rgba(192,132,252,0.15)' : colors.surface,
                      borderWidth: active ? 1 : 0, borderColor: 'rgba(192,132,252,0.25)',
                    }}
                  >
                    <Text style={{ fontSize: 12, fontWeight: '600', color: active ? colors.lavender : colors.inkDim }}>
                      {formatHour(parseInt(val.split(':')[0] ?? '9', 10), prefs)}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}

          {showPastStartPrompt && (
            <View
              style={{
                padding: 12,
                borderRadius: 12,
                backgroundColor: 'rgba(244,200,73,0.08)',
                borderWidth: 1,
                borderColor: 'rgba(244,200,73,0.25)',
                gap: 10,
              }}
            >
              <Text style={{ fontSize: 13, color: colors.inkMid }}>
                The start date is in the past. Did you already give the first dose on {formatDisplayDate(fields.startDate, prefs)}?
              </Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {[{ v: true, l: 'Yes' }, { v: false, l: 'No' }].map(({ v, l }) => {
                  const active = firstDoseGiven === v;
                  return (
                    <Pressable
                      key={l}
                      onPress={() => setFirstDoseGiven(v)}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: active }}
                      style={{
                        paddingHorizontal: 16,
                        paddingVertical: 8,
                        borderRadius: 10,
                        backgroundColor: active ? 'rgba(192,132,252,0.15)' : colors.surface,
                        borderWidth: 1,
                        borderColor: active ? 'rgba(192,132,252,0.4)' : colors.rim,
                        minHeight: 36,
                        justifyContent: 'center',
                      }}
                    >
                      <Text style={{ fontSize: 13, fontWeight: '600', color: active ? colors.lavender : colors.inkDim }}>
                        {l}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}
          </>
          )}

          {summary ? (
            <View
              accessibilityRole="summary"
              style={{
                paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12,
                backgroundColor: colors.brandGlow, borderWidth: 1, borderColor: colors.rim,
              }}
            >
              <Text testID="schedule-summary" style={{ fontSize: 14, lineHeight: 20, color: colors.ink }}>{summary}</Text>
            </View>
          ) : null}
        </SectionCard>

        {/* 3. Reminders */}
        {!asNeeded && (
          <SectionCard title="Reminders">
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.ink, fontSize: 14, fontWeight: '500' }}>Important {'—'} keep reminding me</Text>
                <Text style={{ color: colors.inkDim, fontSize: 12, marginTop: 2 }}>
                  If a dose isn't marked given or skipped, the reminder repeats until it is. Leave off for things like weigh-ins.
                </Text>
              </View>
              <Switch
                value={fields.important}
                onValueChange={v => setField("important", v)}
                trackColor={{ true: colors.lavender, false: colors.surface }}
                accessibilityLabel="Important, keep reminding me"
              />
            </View>

            {fields.important && (
              <>
                <FieldLabel label={`Remind again every ${fields.repeatHours} ${fields.repeatHours === '1' ? 'hour' : 'hours'}`} />
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 6, paddingVertical: 2 }}
                >
                  {REPEAT_HOUR_OPTIONS.map((h) => {
                    const active = fields.repeatHours === String(h);
                    return (
                      <Pressable
                        key={h}
                        onPress={() => setField("repeatHours", String(h))}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: active }}
                        accessibilityLabel={`Every ${h} ${h === 1 ? 'hour' : 'hours'}`}
                        style={{
                          minWidth: 44, height: 40, paddingHorizontal: 10, borderRadius: 10,
                          alignItems: 'center', justifyContent: 'center',
                          backgroundColor: active ? colors.brand : colors.surface,
                          borderWidth: 1, borderColor: active ? colors.brand : colors.rim,
                        }}
                      >
                        <Text style={{ fontSize: 14, fontWeight: active ? '700' : '500', color: active ? colors.brandOn : colors.ink }}>
                          {h}h
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
                <Text style={{ color: colors.inkDim, fontSize: 12 }}>
                  Snoozing pauses the repeats; quiet hours hold them until morning.
                </Text>
              </>
            )}

            {isEdit && (
              <View style={{
                flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12,
                paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.rim,
              }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.ink, fontSize: 14, fontWeight: '500' }}>Mute reminders for me</Text>
                  <Text style={{ color: colors.inkDim, fontSize: 12, marginTop: 2 }}>
                    Silences this item's reminders for you only — the schedule and other members are unaffected.
                  </Text>
                </View>
                <Switch
                  value={muted}
                  onValueChange={toggleMute}
                  disabled={savingMute}
                  trackColor={{ true: colors.lavender, false: colors.surface }}
                  accessibilityLabel="Mute reminders for me"
                />
              </View>
            )}
          </SectionCard>
        )}

        {/* 4. More options — collapsed unless the item already uses one */}
        {!asNeeded && (
          <SectionCard
            title="More options"
            subtitle={showMore ? undefined : (taper ? 'Stock tracking' : 'Stop date, stock tracking, what happens after a dose')}
            expanded={showMore}
            onToggle={() => setShowMore((v) => !v)}
          >
            {scheduleModeApplies(fields.frequency) && (
              <View>
                <FieldLabel label="After a dose is given" />
                <View style={{ gap: 8, marginTop: 8 }}>
                  {SCHEDULE_MODE_OPTIONS.map((opt) => {
                    const active = fields.scheduleMode === opt.value;
                    return (
                      <Pressable
                        key={opt.value}
                        onPress={() => setField("scheduleMode", opt.value)}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: active }}
                        style={{
                          paddingHorizontal: 12,
                          paddingVertical: 10,
                          borderRadius: 12,
                          backgroundColor: active ? 'rgba(192,132,252,0.12)' : colors.surface,
                          borderWidth: active ? 1.5 : 1,
                          borderColor: active ? 'rgba(192,132,252,0.5)' : colors.rim,
                          minHeight: 44,
                          justifyContent: 'center',
                        }}
                      >
                        <Text style={{ fontSize: 14, fontWeight: '600', color: active ? colors.lavender : colors.ink }}>
                          {opt.title}
                        </Text>
                        <Text style={{ fontSize: 12, color: colors.inkDim, marginTop: 2 }}>
                          {opt.helper}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            )}

            {!taper && (
              <>
                <FieldLabel label="Stop date (blank = ongoing)" />
                <DatePickerField
                  value={fields.endDate}
                  onChange={v => setField("endDate", v)}
                  show={showEndPicker}
                  onToggle={() => setShowEndPicker((v) => !v)}
                  placeholder="No end date"
                  allowClear
                />
              </>
            )}

            <View style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ flex: 1, gap: 6 }}>
                <FieldLabel label="Doses in stock" />
                <StyledInput
                  value={fields.dosesRemaining}
                  onChangeText={v => setField("dosesRemaining", v)}
                  keyboardType="number-pad"
                  placeholder="e.g. 3"
                />
              </View>
              <View style={{ flex: 1, gap: 6 }}>
                <FieldLabel label="Refill alert at" />
                <StyledInput
                  value={fields.refillThreshold}
                  onChangeText={v => setField("refillThreshold", v)}
                  keyboardType="number-pad"
                  placeholder="e.g. 2"
                />
              </View>
            </View>
            <Text style={{ color: colors.inkDim, fontSize: 12 }}>
              Each dose marked given takes one from stock; you're alerted when it falls to the refill number.
            </Text>
          </SectionCard>
        )}

        {/* Dose history — resolved doses (given / skipped / missed), edit mode only */}
        {isEdit && doseHistory.length > 0 && (
          <SectionCard title="Dose history">
            {doseHistory.map((d) => {
              const status = d.administered_at
                ? { label: 'Given', color: colors.jade }
                : d.skipped === 1
                ? { label: 'Skipped', color: colors.inkDim }
                : { label: 'Missed', color: colors.inkDim };
              return (
                <View
                  key={d.id}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    paddingVertical: 2,
                  }}
                >
                  <Text style={{ fontSize: 13, color: colors.inkMid }}>
                    {formatDueAt(d.due_at, prefs)}{d.dose_amount ? ` \u00B7 ${d.dose_amount}` : ''}
                  </Text>
                  <Text style={{ fontSize: 13, fontWeight: '600', color: status.color }}>
                    {status.label}
                  </Text>
                </View>
              );
            })}
          </SectionCard>
        )}

        {/* Save button */}
        <Pressable
          onPress={handleSave}
          disabled={saving || archiving}
          style={{
            backgroundColor: saving ? 'rgba(192,132,252,0.5)' : colors.lavender,
            paddingVertical: 14,
            borderRadius: 14,
            alignItems: 'center',
            marginTop: 8,
            minHeight: 48,
            justifyContent: 'center',
          }}
        >
          <Text style={{ color: colors.night, fontSize: 15, fontWeight: '700' }}>
            {saving ? 'Saving...' : isEdit ? 'Save Changes' : 'Add Care Item'}
          </Text>
        </Pressable>

        {/* Archive button */}
        {isEdit && (
          <Pressable
            onPress={handleArchive}
            disabled={saving || archiving}
            style={{
              paddingVertical: 14,
              borderRadius: 14,
              alignItems: 'center',
              marginTop: 8,
              backgroundColor: 'rgba(248,113,113,0.08)',
              borderWidth: 1,
              borderColor: 'rgba(248,113,113,0.2)',
              minHeight: 48,
              justifyContent: 'center',
            }}
          >
            <Text style={{ color: colors.rose, fontSize: 15, fontWeight: '600' }}>
              {archiving ? 'Archiving...' : 'Archive medication'}
            </Text>
          </Pressable>
        )}
        </ResponsiveContainer>
      </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function DatePickerField({
  value,
  onChange,
  show,
  onToggle,
  placeholder,
  allowClear,
}: {
  value: string;
  onChange: (v: string) => void;
  show: boolean;
  onToggle: () => void;
  placeholder?: string;
  allowClear?: boolean;
}) {
  const colors = useThemeColors();
  const themeMode = useThemeMode();
  const dateValue = value ? parseDate(value) : new Date();

  return (
    <View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Pressable
          onPress={onToggle}
          style={{
            flex: 1,
            backgroundColor: colors.surface,
            borderWidth: 1,
            borderColor: show ? colors.lavender : colors.rim,
            borderRadius: 10,
            paddingHorizontal: 12,
            paddingVertical: 10,
            minHeight: 44,
            justifyContent: 'center',
          }}
        >
          <Text style={{
            fontSize: 14,
            color: value ? colors.ink : colors.inkDim,
          }}>
            {value || placeholder || 'Select date'}
          </Text>
        </Pressable>
        {allowClear && value ? (
          <Pressable
            onPress={() => { onChange(''); onToggle(); }}
            style={{
              justifyContent: 'center',
              paddingHorizontal: 12,
              minHeight: 44,
            }}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Text style={{ color: colors.inkDim, fontSize: 13 }}>Clear</Text>
          </Pressable>
        ) : null}
      </View>
      {show && (
        <DateTimePicker
          value={dateValue}
          mode="date"
          display={Platform.OS === 'ios' ? 'spinner' : 'default'}
          themeVariant={themeMode}
          textColor={colors.ink}
          onChange={(_event, selected) => {
            if (Platform.OS === 'android') onToggle();
            if (selected) onChange(formatDate(selected));
          }}
          style={{ marginTop: 4 }}
        />
      )}
    </View>
  );
}

function SectionCard({
  title, children, subtitle, expanded, onToggle,
}: {
  title: string;
  children: React.ReactNode;
  /** Shown under the title of a collapsible card while it is closed. */
  subtitle?: string;
  /** When `onToggle` is given the card collapses; `expanded` says whether it is open. */
  expanded?: boolean;
  onToggle?: () => void;
}) {
  const colors = useThemeColors();
  const { rv } = useResponsiveLayout();
  const titleStyle = {
    fontSize: 11,
    fontWeight: '700' as const,
    color: colors.inkMid,
    textTransform: 'uppercase' as const,
    letterSpacing: 1,
  };
  const open = onToggle ? expanded === true : true;
  return (
    <View style={{
      backgroundColor: 'rgba(192,132,252,0.04)',
      borderWidth: 1,
      borderColor: 'rgba(192,132,252,0.12)',
      borderRadius: 16,
      padding: rv(16, 20),
      marginBottom: 16,
      gap: 12,
    }}>
      {onToggle ? (
        <Pressable
          onPress={onToggle}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 }}
        >
          <View style={{ flex: 1 }}>
            <Text style={titleStyle}>{title}</Text>
            {subtitle ? <Text style={{ fontSize: 12, color: colors.inkDim, marginTop: 4 }}>{subtitle}</Text> : null}
          </View>
          <Text style={{ color: colors.inkDim, fontSize: 13 }}>{open ? '▲' : '▼'}</Text>
        </Pressable>
      ) : (
        <Text style={titleStyle}>{title}</Text>
      )}
      {open ? children : null}
    </View>
  );
}

function FieldLabel({ label }: { label: string }) {
  const colors = useThemeColors();
  return (
    <Text style={{
      fontSize: 11,
      fontWeight: '600',
      color: colors.inkDim,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    }}>
      {label}
    </Text>
  );
}

function StyledInput(props: {
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
  maxLength?: number;
  keyboardType?: 'default' | 'number-pad';
  multiline?: boolean;
}) {
  const colors = useThemeColors();
  const themeMode = useThemeMode();
  return (
    <TextInput
      value={props.value}
      onChangeText={props.onChangeText}
      placeholder={props.placeholder}
      placeholderTextColor={colors.inkDim}
      keyboardAppearance={themeMode}
      selectionColor={colors.brand}
      maxLength={props.maxLength}
      keyboardType={props.keyboardType ?? 'default'}
      multiline={props.multiline}
      style={{
        backgroundColor: colors.surface,
        borderWidth: 1,
        borderColor: colors.rim,
        borderRadius: 10,
        paddingHorizontal: 12,
        paddingVertical: 10,
        fontSize: 14,
        color: colors.ink,
        minHeight: props.multiline ? 60 : 44,
        textAlignVertical: props.multiline ? 'top' : undefined,
      }}
    />
  );
}

function PillPicker({
  options,
  value,
  onChange,
}: {
  options: { value: string; label: string }[];
  value: string;
  onChange: (v: string) => void;
}) {
  const colors = useThemeColors();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
      {options.map((opt) => {
        const active = value === opt.value;
        return (
          <Pressable
            key={opt.value}
            onPress={() => onChange(opt.value)}
            style={{
              paddingHorizontal: 12,
              paddingVertical: 8,
              borderRadius: 16,
              backgroundColor: active ? 'rgba(192,132,252,0.2)' : colors.surface,
              borderWidth: 1,
              borderColor: active ? 'rgba(192,132,252,0.4)' : colors.rim,
              minHeight: 36,
              justifyContent: 'center',
            }}
          >
            <Text style={{
              fontSize: 12,
              fontWeight: active ? '600' : '400',
              color: active ? colors.lavender : colors.inkMid,
            }}>
              {opt.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
