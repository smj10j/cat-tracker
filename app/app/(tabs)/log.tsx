import { useEffect, useRef, useState } from 'react';
import {
  View, Text, Pressable, TextInput, ScrollView,
  KeyboardAvoidingView, Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import DateTimePicker from '@react-native-community/datetimepicker';
import { api } from '../../lib/api';
import type { Cat } from '../../lib/api';
import { PRESETS } from '@shared/lib/measurementPresets';
import { useThemeColors, useThemeMode } from '../../hooks/useThemeColors';
import { useResponsiveLayout } from '../../hooks/useResponsiveLayout';
import { ResponsiveContainer } from '../../components/ResponsiveContainer';
import { usePreferences } from '../../contexts/PreferencesContext';
import { todayLocalDate, buildMeasuredAt, formatHour, formatDayLabel, currentHour } from '@shared/lib/formatting';
import { parseDate, formatDateStr } from '../../lib/dateHelpers';
import { BEHAVIORAL_TYPES, VALID_JOURNAL_TAGS, JOURNAL_TAG_LABELS, LIMITS } from '@shared/lib/constants';
import type { WeightUnit } from '@shared/lib/preferences';

type Selections = Partial<Record<string, number>>;

export default function LogScreen() {
  const colors = useThemeColors();
  const themeMode = useThemeMode();
  const { rv } = useResponsiveLayout();
  const { prefs } = usePreferences();

  const hourScrollRef = useRef<ScrollView>(null);
  const [cats, setCats] = useState<Cat[]>([]);
  const [selectedCatId, setSelectedCatId] = useState('');
  const [date, setDate] = useState(todayLocalDate);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [hour, setHour] = useState(currentHour);
  const [weightValue, setWeightValue] = useState('');
  const [weightUnit, setWeightUnit] = useState<WeightUnit>(prefs.weightUnit);
  const [selections, setSelections] = useState<Selections>({});
  const [noteText, setNoteText] = useState('');
  const [noteTags, setNoteTags] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.getCats().then((all) => {
      const active = all.filter(c => !c.deceased_at);
      setCats(active);
      if (active.length === 1 && active[0]) setSelectedCatId(active[0].id);
    });
  }, []);

  const selectedCat = cats.find((c) => c.id === selectedCatId) ?? null;

  const weightValid = weightValue.trim() !== '' && !isNaN(parseFloat(weightValue)) && parseFloat(weightValue) > 0;
  const noteValid = noteText.trim().length > 0;
  const measurementCount =
    (weightValid ? 1 : 0) + Object.keys(selections).filter((k) => selections[k] !== undefined).length;
  const canSubmit = selectedCatId !== '' && (measurementCount > 0 || noteValid);

  function handlePreset(type: string, value: number) {
    setSelections((prev) => {
      if (prev[type] === value) {
        const next = { ...prev };
        delete next[type];
        return next;
      }
      return { ...prev, [type]: value };
    });
  }

  function reset() {
    setWeightValue('');
    setSelections({});
    setNoteText('');
    setNoteTags([]);
    setDate(todayLocalDate());
    setHour(currentHour());
    setShowDatePicker(false);
  }

  function toggleNoteTag(tag: string) {
    setNoteTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));
  }

  async function handleSubmit() {
    if (!canSubmit) return;
    setSaving(true);
    setError(null);

    const measured_at = buildMeasuredAt(date, hour);
    const toCreate: Array<{ type: string; value: number; unit: string }> = [];

    if (weightValid) {
      toCreate.push({ type: 'weight', value: parseFloat(weightValue), unit: weightUnit });
    }
    for (const { key } of BEHAVIORAL_TYPES) {
      const val = selections[key];
      if (val !== undefined) {
        toCreate.push({ type: key, value: val, unit: 'scale' });
      }
    }

    try {
      const ops: Promise<unknown>[] = toCreate.map((m) =>
        api.createMeasurement(selectedCatId, { ...m, measured_at, notes: null })
      );
      // An observation note is independent of the measurement rows — log it too.
      if (noteValid) {
        ops.push(
          api.createJournalEntry(selectedCatId, {
            occurred_at: measured_at,
            text: noteText.trim(),
            tags: noteTags.length > 0 ? noteTags : null,
          })
        );
      }
      await Promise.all(ops);
      setSaved(true);
      reset();
      setTimeout(() => setSaved(false), 2000);
    } catch {
      setError('Some entries could not be saved. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.night }} edges={['top']}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ paddingBottom: 32 }}>
          {/* Header */}
          <ResponsiveContainer style={{ paddingTop: 12, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: colors.rim }}>
            <Text style={{ fontWeight: '700', fontSize: rv(18, 24), color: colors.ink }}>Daily Check-In</Text>
            {selectedCat && (
              <Text style={{ fontSize: 12, color: colors.inkMid, marginTop: 2 }}>{selectedCat.name}</Text>
            )}
          </ResponsiveContainer>

          <ResponsiveContainer style={{ paddingTop: 16, gap: 16 }}>
            {/* Success banner */}
            {saved && (
              <View style={{
                flexDirection: 'row', alignItems: 'center', gap: 12,
                paddingHorizontal: 16, paddingVertical: 12, borderRadius: 16,
                backgroundColor: `${colors.jade}1F`,
                borderWidth: 1, borderColor: `${colors.jade}4D`,
              }}>
                <Text style={{ color: colors.jade }}>{'\u2713'}</Text>
                <Text style={{ color: colors.jade, fontWeight: '600', fontSize: 14 }}>Check-in saved!</Text>
              </View>
            )}

            {error && (
              <View style={{
                paddingHorizontal: 16, paddingVertical: 12, borderRadius: 16,
                backgroundColor: `${colors.rose}1A`,
                borderWidth: 1, borderColor: `${colors.rose}33`,
              }}>
                <Text style={{ color: colors.rose, fontSize: 14 }}>{error}</Text>
              </View>
            )}

            {/* Cat selector */}
            {cats.length !== 1 && (
              <View style={{
                borderRadius: 16, paddingHorizontal: 16, paddingVertical: 12,
                backgroundColor: colors.card,
                borderWidth: 1, borderColor: colors.rim,
              }}>
                <Text style={{ fontSize: 11, fontWeight: '600', color: colors.inkMid, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 8 }}>
                  Cat
                </Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                  {cats.map((c) => (
                    <Pressable
                      key={c.id}
                      onPress={() => setSelectedCatId(c.id)}
                      style={{
                        paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10,
                        backgroundColor: selectedCatId === c.id ? 'rgba(192,132,252,0.15)' : 'rgba(255,255,255,0.05)',
                        borderWidth: 1,
                        borderColor: selectedCatId === c.id ? 'rgba(192,132,252,0.25)' : 'rgba(255,255,255,0.07)',
                      }}
                    >
                      <Text style={{
                        fontSize: 13, fontWeight: '600',
                        color: selectedCatId === c.id ? colors.lavender : colors.inkDim,
                      }}>
                        {c.name}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
            )}

            {/* Date & Time */}
            <View style={{
              borderRadius: 16, paddingHorizontal: 16, paddingVertical: 12,
              backgroundColor: colors.card,
              borderWidth: 1, borderColor: colors.rim,
            }}>
              <Text style={{ fontSize: 11, fontWeight: '600', color: colors.inkMid, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 8 }}>
                When
              </Text>

              {/* Date picker */}
              <Pressable
                onPress={() => setShowDatePicker((v) => !v)}
                style={{
                  backgroundColor: colors.surface,
                  borderWidth: 1,
                  borderColor: showDatePicker ? colors.lavender : colors.rim,
                  borderRadius: 12,
                  paddingHorizontal: 14,
                  paddingVertical: 10,
                  marginBottom: 10,
                  minHeight: 44,
                  justifyContent: 'center',
                }}
              >
                <Text style={{ color: colors.ink, fontSize: 14, fontWeight: '500' }}>
                  {formatDayLabel(date, prefs)}
                  {date !== todayLocalDate() && (
                    <Text style={{ color: colors.inkDim, fontWeight: '400' }}>  {date}</Text>
                  )}
                </Text>
              </Pressable>
              {showDatePicker && (
                <DateTimePicker
                  value={parseDate(date)}
                  mode="date"
                  display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                  themeVariant={themeMode}
                  textColor={colors.ink}
                  maximumDate={new Date()}
                  onChange={(_event, selected) => {
                    if (Platform.OS === 'android') setShowDatePicker(false);
                    if (selected) setDate(formatDateStr(selected));
                  }}
                  style={{ marginBottom: 4 }}
                />
              )}

              {/* Hour selector — auto-scrolls to current hour */}
              <ScrollView
                ref={hourScrollRef}
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 4 }}
                onLayout={() => {
                  // Each pill is ~54px wide (paddingHorizontal 10 + text + gap 4)
                  const pillWidth = 54;
                  const offset = Math.max(0, hour * pillWidth - 100);
                  hourScrollRef.current?.scrollTo({ x: offset, animated: false });
                }}
              >
                {Array.from({ length: 24 }, (_, i) => i).map((h) => (
                  <Pressable
                    key={h}
                    onPress={() => setHour(h)}
                    style={{
                      paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8,
                      minHeight: 36,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: hour === h ? 'rgba(192,132,252,0.15)' : 'transparent',
                      borderWidth: hour === h ? 1 : 0,
                      borderColor: 'rgba(192,132,252,0.25)',
                    }}
                  >
                    <Text style={{ fontSize: 12, fontWeight: '600', color: hour === h ? colors.lavender : colors.inkDim }}>
                      {formatHour(h, prefs)}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            </View>

            {/* Weight */}
            <View style={{
              borderRadius: 16, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 16,
              backgroundColor: colors.card,
              borderWidth: 1, borderColor: colors.rim,
            }}>
              <Text style={{ fontSize: 11, fontWeight: '600', color: colors.inkMid, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 12 }}>
                Weight
              </Text>
              <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                <TextInput
                  value={weightValue}
                  onChangeText={setWeightValue}
                  placeholder="e.g. 9.4"
                  placeholderTextColor={colors.inkDim}
                keyboardAppearance={themeMode}
                selectionColor={colors.brand}
                  keyboardType="decimal-pad"
                  returnKeyType="done"
                  style={{
                    flex: 1,
                    backgroundColor: colors.surface,
                    borderWidth: 1, borderColor: colors.rim,
                    borderRadius: 12,
                    paddingHorizontal: 14, paddingVertical: 12,
                    color: colors.ink, fontSize: 16,
                    minHeight: 44,
                  }}
                />
                <View style={{ flexDirection: 'row', gap: 4 }}>
                  {(['lbs', 'kg'] as const).map((u) => (
                    <Pressable
                      key={u}
                      onPress={() => setWeightUnit(u)}
                      style={{
                        paddingHorizontal: 14, paddingVertical: 12, borderRadius: 12,
                        minHeight: 44,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: weightUnit === u ? 'rgba(192,132,252,0.15)' : 'rgba(255,255,255,0.05)',
                        borderWidth: 1,
                        borderColor: weightUnit === u ? 'rgba(192,132,252,0.25)' : 'rgba(255,255,255,0.07)',
                      }}
                    >
                      <Text style={{ color: weightUnit === u ? colors.lavender : colors.inkDim, fontWeight: '600', fontSize: 14 }}>
                        {u}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
              <Text style={{ fontSize: 12, color: colors.inkDim, marginTop: 8 }}>
                Leave blank to skip
              </Text>
            </View>

            {/* Behavioral observations */}
            <View style={{
              borderRadius: 16, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8,
              backgroundColor: colors.card,
              borderWidth: 1, borderColor: colors.rim,
            }}>
              <Text style={{ fontSize: 11, fontWeight: '600', color: colors.inkMid, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 4 }}>
                Observations {'\u2014'} tap to select, skip any row
              </Text>

              {BEHAVIORAL_TYPES.map(({ key, label }, i) => {
                const presets = PRESETS[key] ?? [];
                const selectedVal = selections[key];
                const isLast = i === BEHAVIORAL_TYPES.length - 1;

                return (
                  <View
                    key={key}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 8,
                      paddingVertical: 8,
                      borderBottomWidth: isLast ? 0 : 1,
                      borderBottomColor: colors.rim,
                    }}
                  >
                    <Text style={{
                      width: 64, fontSize: 12, fontWeight: '500', flexShrink: 0,
                      color: selectedVal !== undefined ? colors.ink : colors.inkDim,
                    }}>
                      {label}
                    </Text>

                    <View style={{ flex: 1, flexDirection: 'row', gap: 4 }}>
                      {presets.map((preset) => {
                        const isSelected = selectedVal === preset.value;
                        return (
                          <Pressable
                            key={preset.value}
                            onPress={() => handlePreset(key, preset.value)}
                            disabled={saving}
                            style={{
                              flex: 1,
                              borderRadius: 8,
                              paddingVertical: 8,
                              paddingHorizontal: 2,
                              minHeight: 44,
                              alignItems: 'center',
                              justifyContent: 'center',
                              backgroundColor: isSelected
                                ? (preset.concern ? 'rgba(248,113,113,0.18)' : 'rgba(74,222,128,0.13)')
                                : colors.surface,
                              borderWidth: isSelected ? 1.5 : 1,
                              borderColor: isSelected
                                ? (preset.concern ? 'rgba(248,113,113,0.45)' : 'rgba(74,222,128,0.35)')
                                : 'rgba(255,255,255,0.07)',
                            }}
                          >
                            <Text style={{
                              fontSize: 11, fontWeight: '600', lineHeight: 14, textAlign: 'center',
                              color: isSelected
                                ? (preset.concern ? colors.rose : colors.jade)
                                : colors.inkDim,
                            }}>
                              {preset.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                );
              })}
            </View>

            {/* Note (observations journal) */}
            <View style={{
              borderRadius: 16, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 16,
              backgroundColor: colors.card,
              borderWidth: 1, borderColor: colors.rim,
            }}>
              <Text style={{ fontSize: 11, fontWeight: '600', color: colors.inkMid, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 8 }}>
                📝 Add a note {'—'} optional
              </Text>
              <TextInput
                value={noteText}
                onChangeText={setNoteText}
                placeholder="Anything you noticed today?"
                placeholderTextColor={colors.inkDim}
                keyboardAppearance={themeMode}
                selectionColor={colors.brand}
                multiline
                maxLength={LIMITS.JOURNAL_TEXT}
                textAlignVertical="top"
                style={{
                  minHeight: 72,
                  backgroundColor: colors.surface,
                  borderWidth: 1, borderColor: colors.rim,
                  borderRadius: 12,
                  paddingHorizontal: 12, paddingVertical: 10,
                  color: colors.ink, fontSize: 15, lineHeight: 21,
                }}
              />
              {noteValid && (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
                  {VALID_JOURNAL_TAGS.map((tag) => {
                    const selected = noteTags.includes(tag);
                    return (
                      <Pressable
                        key={tag}
                        onPress={() => toggleNoteTag(tag)}
                        style={{
                          paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999,
                          minHeight: 34, justifyContent: 'center',
                          backgroundColor: selected ? 'rgba(192,132,252,0.18)' : colors.surface,
                          borderWidth: 1,
                          borderColor: selected ? 'rgba(192,132,252,0.4)' : 'rgba(255,255,255,0.07)',
                        }}
                      >
                        <Text style={{ fontSize: 12, fontWeight: selected ? '700' : '500', color: selected ? colors.lavender : colors.inkDim }}>
                          {JOURNAL_TAG_LABELS[tag] ?? tag}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              )}
            </View>

            {/* Submit */}
            <View style={{ paddingTop: 4 }}>
              {measurementCount > 0 && selectedCatId ? (
                <Text style={{ textAlign: 'center', fontSize: 12, color: colors.inkMid, marginBottom: 12 }}>
                  Logging {measurementCount} measurement{measurementCount !== 1 ? 's' : ''} for{' '}
                  <Text style={{ color: colors.ink, fontWeight: '600' }}>{selectedCat?.name ?? '\u2026'}</Text>
                </Text>
              ) : null}
              <Pressable
                onPress={handleSubmit}
                disabled={!canSubmit || saving}
                style={{
                  backgroundColor: colors.brand,
                  borderRadius: 12,
                  paddingVertical: 16,
                  alignItems: 'center',
                  opacity: canSubmit && !saving ? 1 : 0.4,
                }}
              >
                <Text style={{ color: colors.brandOn, fontWeight: '600', fontSize: 14 }}>
                  {saving ? 'Saving\u2026' : 'Log Check-In'}
                </Text>
              </Pressable>
              {!canSubmit && !saving && (
                <Text style={{ textAlign: 'center', fontSize: 12, color: colors.inkDim, marginTop: 8 }}>
                  {!selectedCatId
                    ? 'Select a cat above to continue'
                    : 'Select at least one measurement above to log'}
                </Text>
              )}
            </View>
          </ResponsiveContainer>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
