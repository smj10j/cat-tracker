# Cat Tracker — TODO

## Status Key
- [ ] Not started
- [-] In progress
- [x] Complete

---

## Phase 70: Aura may skip and snooze (PRD-aura-api) (2026-12-30)

Triggered by: owner — skip and snooze doses and care items from Aura, as the apps can.

- [x] PRD-aura-api decision, API.md § Aura, SECURITY.md, REGISTRY
- [x] Worker: `POST /aura/v1/skip` and `/snooze`, their undo; `can`, `snoozed`, `skipped` in the day; tests
- [x] PR #5 reviewed, merged and deployed (worker 7ccd1f55, 2026-12-30; no migration). Tests: shared 423, worker 267, frontend 119, app 178. Without a token the two new paths answer 401. Not tried with Aura's token

---

## Phase 69: The cats' photos in Aura (PRD-aura-api) (2026-12-26)

Triggered by: owner — Aura should show each cat's own profile photo, in the circle the apps show.

- [x] PRD-aura-api decision, API.md § Aura
- [x] Worker: `photo` in the day, `GET /aura/v1/photo/:cat`; tests
- [x] PR #4 reviewed, merged and deployed (worker 6d16c5d2, 2026-12-26); without a token the new path answers 401. Not tried with Aura's token
- [x] Review follow-up: a test that the photo is the cat's own stored picture whatever address `photo_url` holds, and that none is fetched (fails against a route that takes the key from the address); SECURITY.md says what Aura's token opens, photos included. Worker tests 255. Nothing to deploy (test and doc only)

---

## Phase 68: Aura feed lands in the Food tab (PRD-aura-api) (2026-12-26)

Triggered by: owner — a feed tapped in Aura was a `fed` measurement, which the iOS history has no tab for. A tap should read as the cat ate All of its food.

- [x] PRD-aura-api decision, API.md § Aura
- [x] Worker: `POST /aura/v1/feed` stores `food` = All (3); old `fed` rows still count as fed; tests
- [x] Shared: comment on the `fed` label (kept for old rows)
- [x] Tests: shared 423, worker 252, frontend 119, app 178; drift clean. Worker ec0b07d5 deployed (web not redeployed: only a comment changed in shared)
- [x] Prod: Luna's one existing `fed` row (2026-12-26 20:33 UTC) converted to `food` = All at the owner's request; no `fed` rows remain

---

## Phase 67: Care Schedules v2 (PRD-care-schedules) (2026-12-26)

Triggered by: owner bug/feature list — day-of-month, iPad contrast, duplicate 9/10 AM reminders, persistent reminders, tapers, form review.

- [x] PRD, REGISTRY, API.md, TDD/web.md, README, CLAUDE.md file map
- [x] Shared: `schedule.ts` engine (calendar-monthly, taper, summary), form logic, presets, types
- [x] Worker: schema + migration, `syncFutureDoses` reconcile (cron, timezone change, edit, re-anchor), per-dose amount, persistent reminders, Aura per-dose amount
- [x] Web + iOS: restructured care-item form (What / Schedule / Reminders / More options); lists, sitter view and inbox show per-dose amount and new frequency labels
- [x] iOS: date wheels, keyboards and entry fields follow the theme (iPad washed-out numbers) — not reproduced on a device; see PRD § F
- [x] Tests: shared 423, worker 251, frontend 119, app 178; frontend + app tsc clean; drift clean
- [x] Prod: 6 ALTER TABLEs applied and verified; `aura_entries` created; worker f6960552 + Pages 6a7761fa deployed
- [x] Prod: removed Lyla's stray 10 AM weight dose for 2026-12-26; remaining future off-grid doses are removed by the cron reconcile
- [x] iOS v1.0.7 build → TestFlight (2026-12-26, commit a68524e; first attempt stopped on a signed-out Expo session)

---

## Phase 66: A narrow API for Aura (PRD-aura-api) (2026-12-26)

- [x] PRD, REGISTRY, API.md, SECURITY.md
- [x] Worker: `/aura/v1/` (day, feed, dose, weight, undo) with its own token; `aura_entries` table; tests
- [x] Shared: label for the `fed` measurement type
- [x] Migrate, deploy the Worker and the web frontend (2026-12-26, with Phase 67)
- [ ] Owner: set `AURA_HOUSEHOLD_ID` and `AURA_TOKEN` (secrets; the token must also be given to Aura)
- [x] REGISTRY.md: mark `Implemented` (endpoints answer 404 until the owner sets the two secrets)

---

## Phase 65: Trend evaluation window — stale weight alerts (PRD-trend-window) (2026-08-21)

Triggered by: owner reported that Luna, stable at 8.25 lb for 3 months after an earlier decline from 9.0 lb, still shows a `concerning` alert citing a weekly loss percentage. Reproduced: every period classifies `ok`; the alert comes entirely from the unconditional cumulative loss-from-peak branch and clears only when the old data ages out of the 180-day referencePeak window.

### Docs (first, per execution loop)
- [x] `docs/research/weight-thresholds.md`: retract the "cumulative loss is unconditionally a trend" rationale; document trend window, stabilization gate, worst-period filter, and the accepted sub-noise-floor limitation
- [x] `docs/PRDs/PRD-trend-window.md` (new) + REGISTRY.md entry

### Implementation
- [x] `shared/lib/healthMetrics.ts`: `trendWindowDays` (default 90) bounds rate escalation; `PeriodHealth.withinTrendWindow`
- [x] `shared/lib/healthMetrics.ts`: OLS loss-episode stabilization gate (≥4 measurements, ≥56-day span, fitted total change vs 1.5% noise floor); demote ≥10% to `watch`, suppress 4–10%
- [x] `shared/lib/healthMetrics.ts`: `buildSummary` worst-period filtered to non-ok + in-window; stabilized-state copy
- [x] `shared/lib/alertAck.ts`: `assessmentDirection` uses the same in-window filter
- [x] `shared/lib/correlations.ts`: `detectTrend` window (26 weeks) with full-series fallback
- [x] Web + iOS: render the stabilized state (profile hero, health guidance, insights, memorial, vet export)
- [x] Web + iOS: cat profile chart defaults to last 6 months (or full record if shorter)

### Verification
- [x] Tests: Luna scenario, Oscar regression, ≥10% plateau demotion, sparse-data no-op, stale-pair non-escalation
- [x] All 4 suites green (shared 386, worker 209, frontend 106, app 175); frontend+app tsc clean; drift clean
- [x] Docs: API.md thresholds shape, TDD/web.md healthMetrics row
- [x] Fixed pre-existing copy bug: a >3%/week *gain* was described as "%/week loss"
- [x] Commit + push
- [x] Deploy web + worker (2026-08-21) — worker version cc01e592; Pages deploy 2097f692; prod bundle verified serving the new algorithm

---

## Phase 64: WP4g + Sessions 5–6 (approved PRDs) → v1.0.5 TestFlight (2026-07-02)

Triggered by: owner asked to implement ROADMAP WP4g plus session-plan Sessions 5 and 6 (all already-Approved PRDs), then ship one TestFlight build. v1.0.4 is already in App Store review and contains all prior repo work, so this train is **v1.0.5**. Deploy worker+frontend and commit per feature; single TestFlight build at the very end.

### WP4g — Actionable iOS notifications Phase A (PRD-actionable-notifications) ✅
- [x] Schema: `medication_doses.snoozed_until` (prod migration applied + verified)
- [x] Worker: `POST /api/doses/:id/snooze` (default 60m, max 24h; sets snoozed_until, clears notification_sent_at; 409 on resolved so it can't resurrect a WP1c-missed dose); cron unified due-query excludes currently-snoozed / re-pings on elapse; email fallback respects snooze
- [x] Shared: `snoozeDose` on CatTrackerApi; MedicationDose.snoozed_until; both clients
- [x] iOS: `care_dose` + `care_dose_group` notification categories (Mark given / Mark all given / Snooze 1h) + background response handler (idempotent administer, snooze, failure-fallback local notification); cron push gains categoryId + doseIds
- [x] Web: inline Snooze on NotificationsPage rows + snoozed-state rendering ("💤 Snoozed until …")
- [x] Tests: 6 snooze endpoint tests; all 4 suites green (shared 335, worker 178, frontend 78, app 173); fixed 2 pre-existing flaky catAge tests + app User.email_reminders type gap; db migrate remote+local; deployed web+worker

### Session 5a — Health alert acknowledgment (PRD-alert-acknowledgment) ✅
- [x] Schema: `alert_acknowledgments` table (prod + local migrated + verified)
- [x] Worker: PUT/DELETE/resolve `/api/cats/:id/acknowledgment`; embed active non-expired `acknowledgment` in GET /api/cats(/:id) (batched, no N+1); Contributor+ gating; note ≤280; read-side expiry
- [x] Shared: `alertAck.ts` (`applyAcknowledgment` + `assessmentDirection`, 14 tests); LIMITS.ACK_NOTE + VALID_ACK_* + ACK_EXPIRY_DAYS; apiTypes methods; AckRecord type; Cat.acknowledgment
- [x] Web + iOS: InsightsPanel "I'm on it" + inline note + muted acknowledged state (keeps real status, adds "Acknowledged by … · date" + Undo); Home card muted pill + ok-rank sort; hero mute; vet export transparency line (never muted); auto-resolve on return-to-ok
- [x] Tests (shared 349, worker 184, frontend 78, app 173; drift clean); migrate remote; deployed web+worker

### Session 5b — Observations journal (PRD-notes-journal) ✅
- [x] Schema: `journal_entries` table (prod migration verified)
- [x] Worker: CRUD routes (`GET/POST /cats/:id/journal`, `PUT/DELETE /journal/:id`); tag validation; deceased 403; cat-delete R2 sweep. **Phase B photo upload deferred** — R2 `journal/` delete-sweep wired, upload UI not
- [x] Shared: VALID_JOURNAL_TAGS (15) + labels; apiTypes methods; JournalEntry + TimelineItem types; `groupTimelineByDay`
- [x] Web + iOS: entry form, timeline interleave + tag filter, check-in quick-add, vet export "Owner observations" (cap 30)
- [x] Tests (worker journal 10, shared timeline 4), migrate remote, deploy web+worker, commit, push

### Session 6a — Body Condition Score (PRD-body-condition) ✅
- [x] docs/research: WSAVA 9-point BCS citation FIRST (verified Tier 1 — `docs/research/body-condition.md` already in HEAD; verbatim descriptions + 4–5/9 band cited to JSAP 2011)
- [x] Shared: `bcs` in VALID_MEASUREMENT_TYPES + labels; `BCS_PRESETS` (verbatim WSAVA) + `getBcsPreset`/`getScaleValueLabel`; `scaleRange`; NOT behavioral, NOT in check-in
- [x] Worker: per-type value validation (bcs 1–9, behavioral 0–3) in measurements + import routes; bcs must use unit 'scale'
- [x] Web + iOS: `BcsPicker` (nine 1–9 segments, verbatim copy) + fixed 1–9 axis stepped "Condition" chart tab; history/export via getScaleValueLabel
- [x] Tests (worker +5, shared +helpers, web +2 files, app +2) + check-shared-drift clean, deploy web+worker, commit, push. No interpretive copy (Phase B/C citation-gated).

### Session 6b — Notification digest + preferences (PRD-actionable-notifications Phases B/C) ✅
- [x] Schema: `notification_prefs` + `care_item_mutes` tables (prod migration verified)
- [x] Worker: digest cron (≥digest_time guard, once/user-local-day via digest_last_sent_date, silent when empty); quiet-hours defer for digest + 24h follow-up (midnight-wrap safe); per-(user,item) mute exclusion across due-hour push + follow-up + digest; `GET/PUT /api/notification-prefs`; `PUT /api/medications/:id/mute` + per-caller `muted` flag on medications
- [x] Shared: apiTypes methods (getNotificationPrefs/updateNotificationPrefs/setMedicationMute); NotificationPrefs type; pure `inQuietHours`/`isValidHM` (unit-tested)
- [x] Web + iOS: Settings → Notifications section (digest toggle+time, quiet hours, muted-items list); care-item "Mute reminders for me" toggle
- [x] Tests (worker prefs+mute+cron-digest 10, shared notifications 5), migrate remote, deploy web+worker, commit, push

### Ship
- [ ] Bump app version 1.0.4 → 1.0.5; `/deploy` (all suites → web+worker → local IPA → TestFlight submit + log)
- [ ] REGISTRY.md: move the 4 Approved PRDs → Implemented (or Partial where phased); update ROADMAP checkboxes
- [ ] Update MEMORY.md

---

## Phase 63: Approvals + WP1–WP4 implementation (2026-07-02)

Triggered by: owner approved PRD-actionable-notifications, PRD-body-condition, PRD-alert-acknowledgment, PRD-notes-journal; approved interval re-anchoring (WP1e) and web-push drop (WP4f); OK'd invite-token rotation; deferred ideal-weight-band. Then: implement ROADMAP WP1–WP4.

### Decisions logged
- [x] REGISTRY.md: 4 PRDs → `Approved`
- [x] PRD-medication-reminders: "Approved decisions (2026-07-02)" (re-anchoring approved, web push dropped)
- [x] PRD-household-sharing: resolved decision #8 (invite token rotation)
- [x] PRD-features-backlog: ideal-band deferral logged
- [x] ROADMAP.md: 1e/4f/4g, WP7 annotations, session plan updated

### WP1 — Care schedule correctness
- [x] Schema: `missed` on medication_doses, `schedule_mode` on medications (deployed to prod DB)
- [x] generateDoses windowing: max one interval before user-local today
- [x] Cron: auto-expire stale overdue doses to `missed`; one-time prod sweep marked 310 stale doses missed
- [x] PUT regeneration boundary → user-local today
- [x] Bulk dose actions endpoint + first_dose_given on POST
- [x] Re-anchor on administer for `interval` mode; decrement doses_remaining (4e); cron/PUT/auth-migration honor anchor via effectiveAnchorStart
- [x] Web + iOS: past-start-date prompt, schedule-mode toggle, bulk overdue actions, missed-state in dose history
- [x] Tests (all 4 suites), db migrate remote, deploy, commit, push

### WP2 — Timezone & date sweep
- [x] Verified both clients already sync timezone at sign-in (naive doses self-heal via lazy migration); catAge day-of-month fix; UTC boundaries audited + documented; DST/extreme-tz tests confirmed + catAge tests added

### WP3 — Data integrity & error handling
- [x] Import validation parity + preview; ConfirmDialog (promise-based hook) replacing all alert/confirm sites; iOS refresh-failure banner; error copy fixed

### WP4 — Care & notifications QoL
- [x] 4a PRN log-dose endpoint + button both platforms + last_given_at; 4b single 24h follow-up push; 4d email fallback digest + settings toggle both platforms; 4e (folded into WP1)
- [ ] 4g actionable-notifications Phase A (iOS notification categories + snooze) — next session, with TestFlight build

---

## Phase 62: PRD ideation + flesh-out pass (docs-only, 2026-07-02)

Triggered by: user asked for new feature/QoL PRDs beyond the existing set, deeper specs for unimplemented PRDs, and an updated roadmap with an approval queue.

- [x] Write 9 new Draft PRDs: vet-visits, lab-results, body-condition, notes-journal, actionable-notifications, onboarding, sitter-live-link, ios-widgets, android
- [x] Deepen 6 existing Draft PRDs: alert-acknowledgment (episode-model ack identity), behavioral-trends (reframed — web has no chart, iOS does), household-sharing-phase2 (audit-log reuse decision, lock-out recovery), device-integrations + HA + Tuya connectors (implementation-spec addenda)
- [x] Detail remaining scope in all 7 Partial PRDs: medication-reminders (found: administer never decrements doses_remaining), household-sharing (found: reminder email must rotate invite token), ux-redesign, accessibility, usability, app-settings, features-backlog
- [x] REGISTRY.md: 9 new Draft rows + detail sections; date bumps on 13 updated PRDs
- [x] README.md: add docs/ROADMAP.md to Documents table
- [x] ROADMAP.md: WP7 rewritten as full PRD review queue; parking lot added
- [x] Commit + push

Awaiting: product-owner approval decisions on the WP7 queue (see docs/ROADMAP.md).

---

## Phase 61: Bug audit + delivery roadmap (docs-only, 2026-07-02)

Triggered by: user reported care-item date bugs (sub-q fluids every 3 days with a past start date → permanent overdue pileup) and asked for a comprehensive multi-session roadmap.

- [x] Full-codebase audit: care/dose scheduling, timezone handling, validation gaps, error-handling gaps, test coverage
- [x] Write `docs/ROADMAP.md` — 7 work packages (WP1 care schedule correctness … WP7 PRD-gated features) with file:line evidence and a session plan
- [x] Commit + push

Follow-ups: execute WP1 next session (see docs/ROADMAP.md).

---

## Phase 60: Care Extensions — SubQ fluids, PRN, Sitter View (PRD-care-extensions.md, 2026-05-05)

Triggered by: user request — three improvements to the Care section. (1) add subcutaneous fluids as a preset, (2) support care items with no schedule that are given only as needed (no notifications), (3) make the Care section easy to share with a cat sitter via a single screenshot.

### Implementation
- [x] Write PRD-care-extensions.md and add to REGISTRY.md (Approved)
- [x] Add `subq_fluids` care type, icon, label; add SubQ fluids preset in `shared/lib/medicationPresets.ts`
- [x] Add `as_needed` to `VALID_FREQUENCIES`; strip schedule/stock fields in `buildCareItemPayload` when as-needed
- [x] Worker: skip `generateDoses` when frequency is `as_needed`; exclude PRN from cron extension and refill alerts
- [x] Web `MedicationFormPage` — "As needed" frequency option that hides schedule + stock cards
- [x] iOS `care-item.tsx` — same as_needed behavior
- [x] Web Care tab — split into Scheduled vs As-needed groups, both linkable
- [x] Web `/cats/:id/sitter` route — read-only screenshot-friendly view; "Sitter view" button on Care tab
- [x] Tests for shared (327), worker (154), frontend (62), app (161); all green
- [x] Deploy worker + frontend (reconciled 2026-07-02 — shipped with v1.0.2 per docs/app-store-submissions.md)
- [x] Commit and push to `claude/add-care-options-U5daJ`

### Out of scope (follow-ups)
- [x] Native iOS Sitter View screen — implemented in Phase 60.5 (2026-05-05)
- [ ] PRN administration log — explicit "I gave a dose now" timestamp record

---

## Phase 60.5: iOS Sitter View — native screen + share sheet (2026-05-05)

Triggered by: user opened the iOS app after 1.0.1 deploy and asked "I don't see a simple screenshot I could send to a cat sitter". The web Sitter view was working at `/cats/:id/sitter`, but the iOS app lacked an entry point.

### Implementation
- [x] Amend PRD-care-extensions.md — bring iOS Sitter View in scope
- [x] Add `app/app/cats/[id]/sitter.tsx` — native screen mirroring web layout
- [x] Native share via `expo-print.printToFileAsync` (HTML→PDF) + `expo-sharing.shareAsync` (system share sheet)
- [x] Register the screen in `app/app/_layout.tsx`
- [x] Add "🐾 Sitter view" entry on the Care tab (below Reminders & Notifications)
- [x] Smoke + content tests in `app/__tests__/screens/smoke.test.tsx`; mock `expo-print` in `setup.ts`
- [x] Bump app version 1.0.1 → 1.0.2 (Apple closed the 1.0.1 train after submission)
- [x] Deploy to TestFlight (reconciled 2026-07-02 — v1.0.2 submitted per docs/app-store-submissions.md)

---

## Phase 59: Device-integration competitive research + PRD decomposition (2026-04-17)

Triggered by: user noticed Padr (competitor) achieves device ingest via Home Assistant, Smart Life/Tuya. Prompts re-examination of the Draft PRD-device-integrations.md which assumed no vendor OAuth was reachable.

### Research
- [x] Competitive scan: Padr, PetDesk, Tractive (post-Whistle), PetPace, 11pets, Petable
- [x] Tuya / Smart Life Developer Platform OAuth2 reachability and pricing
- [x] Home Assistant long-lived access token + REST API pattern (how Padr wires in HA)
- [x] Matter 1.5 pet device type coverage (verdict: none, defer 24+ months)
- [x] SmartThings status (verdict: ignore, pet ecosystem never developed)
- [x] PetLibro / PetKit non-Tuya cloud HACS integrations (reverse-engineered, stable)

### Documentation
- [x] Add §10 Competitive research addendum (2026-04-17) to PRD-device-integrations.md — reframes Tuya as reachable, introduces HA-pull-mode pattern, decomposes future work into child PRDs
- [x] Create PRD-home-assistant-connector.md (Draft) — pull-mode connector for HA users who don't want to write YAML; paste URL + LLAT, entity picker, Worker polls /api/states
- [x] Create PRD-tuya-connector.md (Draft) — OAuth2 into Tuya Cloud Dev Platform, unlocks long-tail Amazon-tier feeders/fountains/scales, free tier sufficient for pilot (1M req/mo, 100 users)
- [x] Update REGISTRY.md with both new Draft PRDs; link parent PRD → children
- [x] Commit + push

### Not scoped here (follow-ups, require product-owner decisions)
- [ ] PRD-vendor-cloud-connectors.md — policy decision on whether to ship PetLibro/PetKit reverse-engineered clients server-side (contradicts existing "no reverse-engineered clients" posture in PRD-device-integrations §2.2). Do not write until product owner weighs in.
- [ ] PRD-healthkit-bridge.md — bidirectional (read + write) HealthKit integration, iOS only. Existing PRD §3 Tier 2 tentatively scoped; promote to its own PRD if §8 Q2 / Q17 approved.
- [ ] PRD-ifttt-one-pager.md — docs-only Litter-Robot→Whisker Health applet. Existing PRD §3 Tier 3 covers; probably doesn't need its own PRD, just the 1-day docs task.

### Verification
- [x] No code changes — docs-only sprint
- [x] All three files render correctly in GitHub markdown
- [x] REGISTRY.md summary table and detail sections both updated

---

## Phase 58: Visual Identity v2 — Lamplight + 5-Theme Picker (PRD-visual-identity-v2.md, 2026-04-15)

### Phase 0 — Tokenization sweep (mandatory groundwork, no visible change)
- [x] Define canonical TOKEN_CONTRACT in shared/lib/themeTokens.ts (token name list, families, modes, contrast pairs)
- [x] CI test: parse frontend/src/index.css, assert every variant block defines exactly TOKEN_CONTRACT
- [x] CI test: extend to parse app/global.css too (iOS) — finds :root + .dark blocks
- [x] CI test: assert every brand/ink token clears AA (4.5:1 body, 3:1 non-text) against its bg
- [x] Fix: brand-on changed from #ffffff to #16111f for dark-mode purple (pre-existing AA failure)
- [x] Add missing brand/health/state tokens to frontend/src/index.css :root + [data-theme="light"] (mapped to existing visual hexes)
- [x] Add missing --color-surface token to web :root (was missing)
- [x] Expand app/global.css from ~10 to full token contract (brand, health, state, surface, notification)
- [x] Restructure app/lib/colors.ts: brand/health/state per theme (not in static `accent`); `lavender`/`amber` as backward-compat aliases
- [x] Update app/tailwind.config.ts: lavender/amber/jade/honey/coral/rose → CSS var-backed (theme-reactive)
- [x] Widen Palette type to accept both dark + light palettes
- [x] Audit + replace hardcoded brand/health hexes across frontend/src/ (22 files, 99 sites → var(--color-*))
- [x] Audit + replace hardcoded hexes across app/ (7 consumer files → colors.X from useThemeColors)
- [x] household.tsx: ROLE_COLORS converted from static map to per-theme function
- [x] Recharts chart components: var() strings in stroke/fill resolve automatically via SVG CSS var support — no hook needed
- [x] Replace inline hexes in :focus-visible, .btn-primary, .input-dark with tokens
- [x] .glow-* helpers: rgba forms documented (Safari compat); deferred to Phase 1 with color-mix
- [ ] Second pass: rgba() brand/health forms (hex+alpha suffixes like `${colors.brand}33` vs CSS var) — flag for Phase 1
- [ ] CatExportPage print styles: intentionally left as static for white-paper output; separate print-palette decision needed
- [x] All 4 test suites pass (shared 300, worker 151, frontend 62, app 161); tsc clean; frontend builds

### Phase 1 — Lamplight default + 5-theme picker + splash refresh
- [x] Define all 5 families × dark+light (10 token blocks) in frontend/src/index.css per §5.1
- [x] Set Lamplight-dark as :root default (compound selector with data-theme-family)
- [x] Add `themeFamily` storage axis (localStorage web, AsyncStorage iOS); keep existing `theme` mode key
- [x] Migration: write `themeFamily=lamplight` on first load if absent
- [x] Extend ThemeContext with family axis (web: ThemeContext.tsx; iOS: ThemeContext.tsx)
- [x] Settings "Theme" picker (web): 5 swatched cards with descriptions
- [x] Settings "Theme" picker (iOS): 5 swatched cards with descriptions
- [x] iOS: familyPalettes in colors.ts with all 5 families × 2 modes
- [x] iOS: useThemeColors reads family from context, returns per-family palette
- [x] Refresh login/splash → CSS vars (var(--color-bg), var(--color-brand-glow), var(--color-ink-mid/dim))
- [x] Pin vet export to Lamplight light (data-theme-family + data-theme attrs on wrapper div)
- [x] Pin pre-auth splash to Lamplight (default :root = lamplight-dark; mode via prefers-color-scheme)
- [ ] One-time release-note row at top of Settings — deferred to deploy
- [x] Test mocks updated with family/setFamily; all 4 suites green
- [x] Contract test passes all 10 web blocks + AA contrast

### Phase 2 — Type unification + hero-stat motif
- [x] Body font → Plus Jakarta Sans (was system-ui; web, already loaded)
- [x] HeroStat component: large tabular numerals + smaller unit + 1px brand underline motif
- [x] Applied to CatProfile hero weight + Home cat-row weight
- [ ] Apply to Daily Check-In confirmation + vet export top stat — follow-up
- [ ] iOS: bundle Plus Jakarta Sans font weights — follow-up (iOS uses system font for now)

### Phase 3 — Phosphor icons + warmth pulse
- [x] @phosphor-icons/react installed (MIT verified)
- [x] StatusIcon component (CheckCircle/Eye/Warning/Siren → ok/watch/concerning/urgent)
- [x] warmth-pulse CSS animation (400ms amber glow on box-shadow)
- [x] prefers-reduced-motion: reduce disables all animations system-wide
- [ ] Replace remaining measurement-type emoji with Phosphor — incremental follow-up
- [ ] InsightsPanel ≤2 surfaces refactor — follow-up
- [ ] CatProfile 5-zone rhythm refactor — follow-up
- [ ] Home cat row avatar 72→88px — follow-up

### Phase 3.5 — Memorial page serif preview (Almanac spirit)
- [x] Fraunces font added via Google Fonts (free, OFL licensed)
- [x] Applied to Memorial cat name + dates; body stays Plus Jakarta
- [x] Memorial avatar ring + note card → brand tokens
- [ ] iOS: bundle Fraunces for Memorial screen — follow-up

### Phase 4 — App-icon options (review only, no swap)
- [x] 5 SVG concepts in app/assets/store/shared/icon-options/ with README
- [x] Concepts: lamp-whisker, amber-heart, warm-circle, glow-paw, lamp-cat
- [ ] App Store screenshots refreshed in Lamplight — separate task
- [x] Live app icon NOT swapped — pending product owner selection

### Verification
- [x] All 4 test suites pass (shared 324, worker 151, frontend 62, app 161 = 698)
- [x] Token-contract CI test green for all 10 (family, mode) web blocks
- [x] AA contrast CI test green for all variants
- [ ] Manual visual QA: Lamplight dark + light on 6 key screens — requires human testing
- [ ] Spot-check one alternate family (Forest) — requires human testing
- [x] Update docs/DESIGN.md to reflect Lamplight as canonical + theme-picker architecture
- [x] Mark PRD-visual-identity-v2.md status `In Progress` in REGISTRY.md (remaining items documented)
- [ ] Deploy frontend; ship iOS via build-ios.sh

---

## Phase 57: iPad Support & App Store Readiness (2026-04-14)

### Part 1 — Responsive Layout System
- [x] Create `useResponsiveLayout` hook with `rv()` helper
- [x] Create `ResponsiveContainer` component
- [x] Update app.json: `supportsTablet: true`
- [x] Update _layout.tsx: conditional orientation lock (portrait on phone, all on iPad)
- [x] Fix LineChart initial width calculation
- [x] Fix BottomNav: inner maxWidth for iPad
- [x] Apply ResponsiveContainer + rv() scaling to Home screen
- [x] Apply ResponsiveContainer + rv() scaling to Log screen
- [x] Apply ResponsiveContainer + rv() scaling to Compare screen
- [x] Apply ResponsiveContainer + rv() scaling to Settings screen
- [x] Apply ResponsiveContainer + rv() scaling to Cat Profile screen
- [x] Apply ResponsiveContainer + rv() scaling to New Cat screen
- [x] Apply ResponsiveContainer + rv() scaling to Edit Cat screen
- [x] Apply ResponsiveContainer + rv() scaling to Care Item screen
- [x] Apply ResponsiveContainer + rv() scaling to Export screen
- [x] Apply ResponsiveContainer + rv() scaling to Memorial screen
- [x] Apply ResponsiveContainer + rv() scaling to Health screen
- [x] Apply ResponsiveContainer + rv() scaling to Wellness screen
- [x] Apply ResponsiveContainer to Notifications screen
- [x] Apply ResponsiveContainer to Household screen
- [x] Apply ResponsiveContainer to Privacy screen
- [x] Apply ResponsiveContainer to Import screen
- [x] Apply responsive layout to Login screen

### Part 2 — App Store Compliance
- [x] Add privacy policy link to Settings
- [x] Add privacy policy link to Login screen
- [x] Verify veterinary disclaimer on wellness/health screens (already present)
- [x] Fix orphan cats "Skip" no-op handler

### Part 3 — Pre-Submission Test Suite
- [x] Update test mocks (setup.ts): add iPad dimension mock helper
- [x] Write appStoreReadiness.test.ts (static analysis — 14 tests)
- [x] Write iPad smoke tests (18 screens rendered at 1024x1366)

### Part 4 — Verification
- [x] All 4 test suites pass (shared: 298, worker: 151, frontend: 62, app: 161)
- [ ] iPad Simulator verification (portrait + landscape) — requires human testing
- [ ] iPhone: zero visual regressions — requires human testing

---

## Phase 56: Cross-Platform Constant & Helper Deduplication (2026-04-12)

### Group 1 — Measurement type constants → shared/lib/constants.ts
- [x] Add MEASUREMENT_TYPE_LABELS, MEASUREMENT_TYPE_LABELS_LONG, BEHAVIORAL_TYPES, BEHAVIORAL_TYPE_SET, BEHAVIOR_CHART_TYPES to shared
- [x] Replace TYPE_OPTIONS in 6 files (MeasurementForm, QuickAdd, CompareChart × 2 platforms)
- [x] Replace MEAS_TYPE_LABELS in CatProfile + app index
- [x] Replace BEHAVIORAL_TYPES in DailyCheckin, log.tsx, CatProfile, app index

### Group 2 — Medication form label maps → shared/lib/medicationPresets.ts
- [x] Add MEDICATION_FREQ_LABELS, MEDICATION_TYPE_LABELS to shared
- [x] Replace local copies in MedicationFormPage + care-item

### Group 3 — roundToHour → shared/lib/formatting.ts
- [x] Add roundToHour to shared, replace in care-item + MedicationFormPage + features.test

### Group 4 — toLocalDatetimeString → shared/lib/formatting.ts
- [x] Move to shared, import in QuickAdd

### Group 5 — Chart LINE_COLORS → shared/lib/constants.ts
- [x] Add CHART_LINE_COLORS to shared, replace in 3 files

### Group 6 — WeightUnit type consistency
- [x] Use WeightUnit type in app log.tsx

### Group 7 — Dead import cleanup
- [x] No unused imports found (formatDateShort is still used)

### Verification
- [x] All 4 test suites pass (shared 244, frontend 62, worker 151, app 115)
- [x] tsc --noEmit clean
- [x] Grep confirms zero orphaned copies

---

## Phase 55: Deduplicate Remaining Cross-Platform Code (2026-04-12)

### Step 1 — Extract medication presets to shared
- [x] Create shared/lib/medicationPresets.ts (MEDICATION_PRESETS, MEDICATION_PRESET_CATEGORIES, MedicationPreset type, formatFrequencyLabel)
- [x] Create re-export files: frontend/src/lib/medicationPresets.ts, app/lib/medicationPresets.ts

### Step 2 — Add missing helpers to shared/lib/formatting.ts
- [x] Add currentHour() export

### Step 3 — Extract native date picker helpers
- [x] Create app/lib/dateHelpers.ts (parseDate, formatDateStr)

### Step 4 — Fix test importing production code
- [x] shared/__tests__/timezone-formatting.test.ts: import formatTimeFromParts from shared instead of reimplementing

### Step 5 — Replace all inline duplicates in consumers
- [x] app/app/cats/[id]/care-item.tsx: remove PRESETS, PRESET_CATEGORIES, formatFrequencyLabel, parseDate, formatDate, todayStr; import from shared
- [x] frontend/src/pages/MedicationFormPage.tsx: remove PRESETS, PRESET_CATEGORIES, formatFrequencyLabel, todayStr; import from shared
- [x] app/app/cats/new.tsx: remove parseDate, formatDateStr; import from app/lib/dateHelpers
- [x] app/app/cats/[id]/edit.tsx: remove parseDate, formatDateStr; import from app/lib/dateHelpers
- [x] app/app/(tabs)/log.tsx: remove parseDate, formatDateStr, currentHour; import from shared
- [x] frontend/src/pages/DailyCheckin.tsx: remove currentHour; import from shared
- [x] frontend/src/components/MeasurementForm.tsx: use buildMeasuredAt and currentHour from shared instead of inline

### Step 6 — Verify
- [x] All 4 test suites pass (shared 244, frontend 62, worker 151, app TS pre-existing only)

---

## Phase 54: Shared Library Consolidation (2026-04-12)

### Step 1 — Reconcile User type
- [x] Add `timezone: string | null` to shared User type

### Step 2 — Add missing types to shared
- [x] Add MedicationInput, HouseholdListItem, DayGroup to shared/lib/types.ts

### Step 3 — Remove duplicate types from frontend api.ts
- [x] Replace 12 duplicate type definitions with imports/re-exports from shared

### Step 4 — Create shared/lib/formatting.ts
- [x] Implement 10 formatting functions (formatTimeFromParts, todayLocalDate, buildMeasuredAt, formatHour, formatDayLabel, groupByDay, formatNextDue, formatFreqShort, formatDueAt, formatFutureDueAt)
- [x] Write shared/__tests__/formatting.test.ts

### Step 5 — Add re-export files
- [x] Create frontend/src/lib/formatting.ts and app/lib/formatting.ts

### Step 6 — Migrate frontend consumers
- [x] CatProfile.tsx: remove 5 local functions, import from shared
- [x] NotificationsPage.tsx: remove 3 local functions, import from shared
- [x] DailyCheckin.tsx: remove 3 local functions, import from shared
- [x] MeasurementForm.tsx: remove 2 local functions, import from shared

### Step 7 ��� Migrate app consumers
- [x] app/cats/[id]/index.tsx: remove 5 local functions, import from shared
- [x] app/notifications.tsx: remove formatTimeFromParts, import from shared
- [x] app/(tabs)/log.tsx: remove 4 local functions, import from shared
- [x] app/cats/[id]/care-item.tsx: remove formatHourLabel, import from shared

### Step 8 — Create shared/lib/constants.ts
- [x] Implement validation constants (VALID_MEASUREMENT_TYPES, VALID_UNITS, VALID_FREQUENCIES, LIMITS, ROLE_LEVEL, hasRole)
- [x] Write shared/__tests__/constants.test.ts

### Step 9 — Migrate worker to shared constants
- [x] measurements.ts, medications.ts, cats.ts, import.ts, household.ts: use shared constants
- [x] frontend/api.ts: use LIMITS.PHOTO_BYTES

### Step 10 — Final verification
- [x] All 4 test suites pass (shared, worker, frontend, app)
- [x] Grep confirms zero orphaned local function copies

---

## Phase 53: Landscape Charts Phase B + C (2026-04-12)

### Phase B — Auto-rotate on native
- [x] Install expo-screen-orientation
- [x] Change app.json orientation from "portrait" to "default"
- [x] Add expo-screen-orientation to plugins
- [x] Lock to portrait on app start in _layout.tsx
- [x] Create useAutoLandscape hook (phone-only, skip tablets >=768px shortest dim)
- [x] Wire into CatProfile: auto-expand current chart tab on landscape rotation
- [x] Wire into Compare: auto-expand chart on landscape rotation
- [x] FullScreenChartModal unlocks orientation on open, locks portrait on close

### Phase C — Swipe dismiss + animation
- [x] FullScreenChartModal: PanResponder swipe-down dismiss from top 60px edge
- [x] FullScreenChartModal: Animated fade-in (200ms) and fade-out (150ms) on open/close
- [x] FullScreenChartModal: swipe-down pulls overlay, spring-back if below threshold
- [x] Web: CSS fade-in animation (150ms) on LandscapeChartOverlay
- [x] Swipe indicator bar at top of modal

### Tests
- [x] useAutoLandscape tablet gate logic (phone vs tablet dimension checks)
- [x] Orientation locking behavior (enum values, portrait/landscape distinction)
- [x] Swipe dismiss threshold constants (edge zone, dismiss distance)
- [x] Mock expo-screen-orientation and expo-localization in test setup
- [x] All 115 app tests pass, 129 shared, 62 frontend

---

## Phase 52: Timezone-Aware Medication Reminders (2026-04-12)

### Shared Library
- [x] Add localToUTC and utcToLocal to shared/lib/dates.ts (DST-correct via Intl)
- [x] 14 new timezone tests (EST/EDT, UTC, Tokyo, Pacific, date rollover, roundtrip)

### Schema & Backend
- [x] Add timezone TEXT column to users table + D1 migration
- [x] PUT /api/auth/me — accept timezone, validate IANA, lazy-migrate future doses to UTC
- [x] generateDoses() produces UTC due_at when user has timezone set
- [x] Update POST/PUT medication handlers and cron to pass user timezone

### Client
- [x] iOS + web: detect timezone, send to backend on login
- [x] iOS + web: convert UTC due_at to local time for all notification displays

### Verification
- [x] All tests pass (112 shared + 115 worker + 70 app + 59 frontend = 356)
- [x] Deployed: worker + D1 migration + frontend

## Phase 51: Localization Preferences + Landscape Charts (2026-04-12)

### Localization & Regional Preferences (PRD-localization-preferences Phase A1+A2)
- [x] Create shared/lib/preferences.ts — types, derivation, format helpers
- [x] Create PreferencesContext for frontend (localStorage) and app (AsyncStorage)
- [x] Wire PreferencesProvider into App.tsx and _layout.tsx roots
- [x] Add Regional section to SettingsPage (web) — date format, time format, weight unit
- [x] Add Regional section to settings.tsx (native) — date format, time format, weight unit
- [x] Migrate healthMetrics.ts: lbsChange → absoluteChange, mixed-unit normalization, displayUnit param
- [x] Migrate frontend date/time display: CatProfile, CompareChart, CorrelationChart, useChartWindow, NotificationsPage, CatExportPage, MemorialPage
- [x] Migrate frontend weight display: WeightChart, Home, DailyCheckin, QuickAdd, MeasurementForm
- [x] Migrate app date/time display: compare, log, export, cat profile, memorial
- [x] Migrate app weight display: compare, cat profile, Home, QuickAdd, MeasurementForm
- [x] Write shared/lib/preferences tests (deriveDefaults, convertWeight, formatDate/Time/Weight)

### Landscape Charts (PRD-landscape-charts Phase A)
- [x] Create ChartExpandButton.tsx (web) — expand icon with first-time tooltip
- [x] Create LandscapeChartOverlay.tsx (web) — React portal, full viewport, Escape/back handling
- [x] Create FullScreenReady.tsx (web) — wrapper with render prop for fullScreen flag
- [x] Integrate landscape into CatProfile WeightChart and MeasurementChart
- [x] Integrate landscape into CompareChart
- [x] Add fullScreen prop to WeightChart and MeasurementChart (responsive height)
- [x] Create ChartExpandButton.tsx (native) — expand icon with AsyncStorage tooltip
- [x] Create FullScreenChartModal.tsx (native) — Modal with SafeAreaView header
- [x] Integrate native landscape into cat profile weight chart
- [x] Integrate native landscape into compare chart
- [x] Write FullScreenReady tests (expand, close, visibility)

### Tests & Deployment
- [x] All shared tests pass (100 tests, 5 files)
- [x] All frontend tests pass (59 tests, 8 files)
- [x] All worker tests pass (115 tests, 9 files)
- [x] All app tests pass (70 tests, 5 files)
- [x] Fix app test setup: sanitize Animated.Value in style props for jsdom
- [x] Update REGISTRY.md: both PRDs → Implemented
- [x] Deploy worker
- [x] Deploy frontend
- [x] Git commit and push

---

## Phase 50: Push Notifications — iOS Native (2026-04-11)

### PRD & Documentation
- [x] Create PRD-push-notifications.md (Approved)
- [x] Update REGISTRY.md with new entry

### Worker Infrastructure
- [x] Add notification_sent_at column to medication_doses (schema + test helpers)
- [x] Create worker/src/lib/push.ts — Expo Push API helper (batch sending, stale token detection)
- [x] Change cron from daily (0 3 * * *) to hourly (0 * * * *)
- [x] Add push notification logic to cron: query due doses, group by user+cat, send via Expo, mark notified
- [x] Stale token cleanup on DeviceNotRegistered errors

### iOS App
- [x] Push token registration in AuthContext after login (getExpoPushTokenAsync + registerDeviceToken)
- [x] Token unregistration on sign out
- [x] NotificationHandler component in root layout (foreground display + tap deep linking)
- [x] Cat profile deep link support (tab=care query param)

### Hour-Only Reminder Time
- [x] iOS care-item form: replace text input with hour-only ScrollView picker
- [x] Web MedicationFormPage: replace type=time input with hour-only select dropdown
- [x] Round existing reminder_time values on load (both platforms)

### Tests
- [x] Push helper tests (batching, error handling, stale tokens) — 7 tests
- [x] Update smoke test mocks (expo-notifications, expo-constants, PreferencesContext)
- [x] All tests pass (74 shared + 65 app + 52 frontend + 115 worker = 306)

### Deployment
- [x] Deploy worker (hourly cron + push logic)
- [x] Run D1 migration (notification_sent_at column)
- [x] Round existing reminder_time values in production
- [x] Deploy frontend (hour-only picker)

## Phase 49: API Versioning B/C + Security Hardening Phase 2 B/C (2026-04-11)

### Security Phase 2 — Phase B
- [x] SEC-12: Data export rate limiting (5 req/hr per user, rate_limits D1 table, 429 + Retry-After)
- [x] SEC-14: Device token validation (regex for Expo/APNs) + per-user cap (10 tokens, prune oldest)
- [x] SEC-15: Audit logging (audit_log D1 table, log key actions, 90-day cron cleanup)

### Security Phase 2 — Phase C
- [x] SEC-10: Device fingerprint binding (device_fingerprint column on sessions, soft enforcement = log only)
- [x] SEC-16: Accepted risk documentation (Authorization header in CORS noted in SECURITY.md)

### API Versioning — Phase B
- [x] Configurable health thresholds: assessHealth accepts optional overrides from /api/config
- [x] Frontend ConfigContext: fetch + cache /api/config, provide thresholds to components
- [x] update-config.sh: script for safe KV config updates with validation and diff preview

### API Versioning — Phase C
- [x] Feature flag checks in UI (gate components on config.features.*)
- [x] 426 Upgrade Required enforcement (server rejects requests below minSupportedVersion)
- [x] Deprecation/Sunset response headers middleware
- [x] Client-version aggregate logging to KV (daily counts by version)

### Cross-Platform
- [x] iOS app: X-API-Version header, 426 handling, ConfigContext for native

### Tests & Deploy
- [x] Worker tests for rate limiting, audit log, device token validation, version enforcement (15 tests)
- [x] Frontend tests for ConfigContext (2 tests) + healthMetrics threshold overrides (4 tests)
- [x] All test suites pass: 108 worker + 74 shared + 42 frontend (3 pre-existing failures from localization)
- [x] Update REGISTRY.md statuses

---

## Phase 48: iOS Bug Fixes & Persistent Bottom Nav (2026-04-11)

### Architecture
- [x] Rearchitect iOS app to use persistent BottomNav component at root layout level
- [x] Replace Tabs navigator with Slot in (tabs)/_layout.tsx
- [x] Create app/components/BottomNav.tsx with Cats/Log/Compare tabs
- [x] Update root _layout.tsx to render BottomNav for all authenticated screens
- [x] Add `edges={['top']}` to all SafeAreaView instances across 16 iOS screens

### Bug Fixes
- [x] Fix weight text clipping in Daily Checkin (increased font size, padding, min-height)
- [x] Add date picker to Daily Checkin with preselection to today (DateTimePicker)
- [x] Extend hour selector to full 24-hour range (was 6 AM–10 PM, now 12 AM–11 PM)
- [x] Add date state to Daily Checkin (was locked to today only)
- [x] Restore time range presets on Compare view (1W, 1M, 3M, 6M, 1Y, All)
- [x] Fix Add Cat sex field wrapping (moved to full-width row, not side-by-side with breed)
- [x] Replace text input birthdate with native DateTimePicker on Add Cat screen

### Cross-Platform Consistency
- [x] Verified web frontend has all features (date picker, time range, bottom nav) already correct
- [x] No web-side changes needed — all bugs were iOS-only

### Regression Tests
- [x] Add BottomNav component test (renders tabs, visibility rules for auth/login)
- [x] Add Compare screen test: time range presets (1W, 1M, 3M, 6M, 1Y, All)
- [x] Add Log screen tests: date picker, 24-hour range, weight input visibility
- [x] Add AddCat screen tests: birthdate picker, sex segmented control
- [x] Add frontend DailyCheckin tests: date picker allows past dates, 24-hour options
- [x] Fix pre-existing type errors in shared test fixtures (missing `notes` field)

### Verification
- [x] All tests pass (74 shared + 65 app + 46 frontend + 93 worker = 278)

## Phase 0: Planning
- [x] Write PRD (docs/PRDs/PRD-mvp.md)
- [x] Write TDD (docs/TDD.md)
- [x] Create this TODO list

## Phase 47: Reduce False-Positive Health Alerts (2026-04-11)

### Documentation
- [x] Update docs/research/weight-thresholds.md with home scale accuracy rationale
- [x] Update vet export methodology in frontend/src/pages/CatExportPage.tsx
- [x] Update vet export methodology in app/app/cats/[id]/export.tsx

### Algorithm (shared/lib/healthMetrics.ts)
- [x] Raise noise floor to 1.5% relative OR 0.2 lbs absolute
- [x] Raise rate thresholds (watch: 0.75%/wk, concerning: 1.5%/wk, watch gain: 2%/wk)
- [x] Add consecutive-period requirement for overallStatus escalation

### Tests (shared/__tests__/healthMetrics.test.ts)
- [x] Update existing threshold tests for new values
- [x] Add test: oscillating ±0.1 lbs on 8 lb cat = ok (Mochi scenario)
- [x] Add test: oscillating ±0.2 lbs on 10 lb cat = ok (Biscuit scenario)
- [x] Add test: 0.1 lb drop on 7 lb cat = ok (Pepper scenario)
- [x] Add test: sustained decline = watch (Oscar scenario)
- [x] Add test: single bad period + recovery = ok (consecutive requirement)

### Verification
- [x] All tests pass (74 shared + 93 worker + 44 frontend + 45 app = 256)
- [x] Review account cats: Mochi=ok, Biscuit=ok, Pepper=ok, Oscar=watch

## Phase 46: iOS Dark/Light/System Theme (2026-04-11)

### Infrastructure (Phase 1)
- [x] Install @react-native-async-storage/async-storage
- [x] Add CSS variables to app/global.css (light :root + .dark override)
- [x] Update app/tailwind.config.ts: darkMode: 'class', CSS var color references
- [x] Create app/lib/colors.ts (dark/light palette constants)
- [x] Create app/hooks/useThemeColors.ts
- [x] Create app/contexts/ThemeContext.tsx (AsyncStorage + NativeWind bridge)
- [x] Update app/app/_layout.tsx (ThemeProvider + dynamic StatusBar)

### Settings UI (Phase 2)
- [x] Add Appearance section with Dark/Light/System segmented control to settings.tsx

### Inline Color Migration (Phase 3)
- [x] app/app/(tabs)/_layout.tsx — tab bar colors
- [x] app/app/(tabs)/index.tsx — cat list
- [x] app/app/(tabs)/log.tsx — daily check-in
- [x] app/app/(tabs)/compare.tsx — compare chart
- [x] app/app/cats/[id]/index.tsx — cat detail
- [x] app/app/cats/[id]/edit.tsx — edit form
- [x] app/app/cats/[id]/care-item.tsx
- [x] app/app/cats/[id]/export.tsx
- [x] app/app/cats/[id]/health.tsx
- [x] app/app/cats/new.tsx
- [x] app/app/household.tsx
- [x] app/app/notifications.tsx
- [x] app/components/QuickAdd.tsx
- [x] app/components/MeasurementForm.tsx
- [x] app/components/InsightsPanel.tsx
- [x] app/components/LineChart.tsx
- [x] app/components/ErrorBoundary.tsx

### Verification
- [x] All tests pass (65 shared + 93 worker + 44 frontend + 45 app = 247)
- [x] Grep confirms no leftover hardcoded dark-theme hex values

## Phase 45: Screen Smoke Tests + CatProfile Hook Fix (2026-04-11)

### Infrastructure
- [x] Install @testing-library/react, @testing-library/jest-dom, jsdom
- [x] Create __tests__/screens/setup.ts with comprehensive RN/Expo mocks
- [x] Update vitest.config.ts: jsdom env for screen tests, automatic JSX

### Smoke Tests (25 tests)
- [x] CatProfile — renders with data, shows name, tabs, edge cases (empty data, deceased, API error)
- [x] Home screen — renders, shows header, shows cat cards
- [x] Compare, AddCat, EditCat, CatExport, CatHealth, Memorial
- [x] Settings, Wellness Guide, Notifications, Household, Privacy

### Bug Fix: CatProfile Rules of Hooks violation
- [x] Move useMemo above early returns in app/app/cats/[id]/index.tsx
  (useMemo was called after conditional returns, violating Rules of Hooks)

### Verification
- [x] All 247 tests pass (65 shared + 93 worker + 44 frontend + 45 app)
- [x] deploy-testflight.sh already runs `cd app && npm test` — no changes needed

## Phase 44: Wellness Guide Navigation — iOS + Web Parity (2026-04-11)

### iOS Home Screen
- [x] Add Wellness Guide card to home screen ListFooter (matches web pattern)

### InsightsPanel — Contextual "Learn More" Link (both platforms)
- [x] Add Wellness Guide link below health CTA in iOS InsightsPanel
- [x] Add Wellness Guide link below health CTA in web InsightsPanel (cross-platform parity)

### Tests
- [x] Run all test suites (93 worker + 44 frontend + 65 shared + 20 app)

### Deploy & Ship
- [x] Commit and push

## Phase 43: PRD — Landscape Mode Full-Screen Charts (2026-04-11)
- [x] Write PRD stub (docs/PRDs/PRD-landscape-charts.md)
- [x] Add to REGISTRY.md
- [x] Multi-pass review (SWE + PM + business/design)
- [x] Product owner approved

## Phase 42: PRD — Localization & Regional Preferences (2026-04-11)
- [x] Write PRD stub (docs/PRDs/PRD-localization-preferences.md)
- [x] Add to REGISTRY.md
- [x] Cross-reference from PRD-app-settings.md
- [x] Multi-pass review (SWE + PM + business/design)
- [x] Product owner approved

## Phase 41: iOS Critical Bug Fixes (2026-04-11)

### Bug 7: Compare tab crashes (SIGABRT)
- [x] Create ErrorBoundary component
- [x] Wrap LineChart in ErrorBoundary with data table fallback

### Bug 6: Notification bell does nothing
- [x] Wire notification bell onPress to router.push('/notifications')

### Bug 5: Health guidance link broken
- [x] Create app/app/cats/[id]/health.tsx (health guidance screen)
- [x] Register health screen in _layout.tsx
- [x] Fix InsightsPanel navigation to /cats/[id]/health

### Bug 1: Data export on native
- [x] Install expo-file-system
- [x] Implement native export via FileSystem + Sharing

### Bug 2: Deceased date picker missing
- [x] Add memorial modal with date picker and note textarea
- [x] Wire "passed away" link to open modal instead of immediate save
- [x] Increase memorial note limit from 150 to 1024 chars (schema, worker, web, iOS)

### Bug 4: No metric type selector on pet page
- [x] Add measurement type pill selector to cat profile
- [x] Show appropriate chart for each measurement type
- [x] Filter history by selected type

### Bug 3: Chart polish (units, axes, legend)
- [x] Add Y-axis unit label to LineChart
- [x] Improve axis tick styling
- [x] Add health status context above weight chart

### Deploy
- [x] Run all tests (93 worker, 109 frontend)
- [x] Expo web export compiles
- [x] Commit and push
- [ ] Deploy to TestFlight via deploy-testflight.sh

## Phase 40: Security Phase 2A + API Versioning A + Chart Time Navigation (2026-04-11)

### Security Phase 2 — Phase A (PRD-security-phase2.md)
- [x] SEC-11: Re-auth gate on account deletion (5-min session age check)
- [x] SEC-11: Add session_age_seconds to GET /api/auth/me response
- [x] SEC-13: apple_token_cache table in schema.sql
- [x] SEC-13: Apple token replay check in POST /api/auth/apple-native
- [x] SEC-13: Cron cleanup for expired apple_token_cache rows
- [x] Tests: auth-security.test.ts (re-auth gate + replay prevention, 5 tests)
- [x] Update docs/SECURITY.md with SEC-11 and SEC-13
- [x] Update docs/API.md with re-auth requirement and session_age_seconds

### API Versioning — Phase A (PRD-api-versioning.md)
- [x] Create KV namespace cat-tracker-config (ID: 7fc5a67f7e774458a99bf41dc7fe761c)
- [x] Add CONFIG_KV binding to wrangler.toml + types.ts
- [x] Implement GET /api/config route (KV read, validation, cache headers, defaults fallback)
- [x] Add X-API-Version middleware to index.ts
- [x] Register config route in index.ts (before auth middleware)
- [x] Add X-API-Version header to frontend api.ts request()
- [x] Tests: config.test.ts (defaults, KV read, cache headers, validation, 6 tests)
- [x] Seed initial config in KV
- [x] Update docs/API.md with config endpoint and versioning policy
- [x] Update docs/TDD/web.md with KV namespace and config route

### Chart Time Navigation — Phases A+B (PRD-chart-time-navigation.md)
- [x] Create useChartWindow hook (frontend/src/lib/useChartWindow.ts)
- [x] Create ChartRangeSelector component (pill bar, scrollable on small screens)
- [x] Integrate into WeightChart (range selector, filtered data, adaptive tick formatter)
- [x] Integrate into MeasurementChart (same pattern)
- [x] Integrate into CompareChart (shared window across all cat series)
- [x] Create SwipeableChart wrapper (touch gesture detection)
- [x] Add chevron indicators and "Today" pill
- [x] Tests: useChartWindow.test.ts (filtering, navigation, edge cases, 10 tests)
- [x] Update docs/TDD/web.md with new components

### iOS App Fixes (discovered during audit)
- [x] Invite acceptance screen: full implementation (preview, accept, decline, error handling, auth gate)
- [x] Add getInvitePreview, acceptInvite, declineInvite to app/lib/api.ts
- [x] Add InvitePreview type to app/lib/api.ts
- [x] Settings screen: add "Household Settings" navigation link
- [x] Verify Expo web export compiles
- [x] All tests passing (93 worker, 109 frontend)

### Deploy + Finalize
- [x] Run worker tests (93 passing)
- [x] Run frontend tests (109 passing)
- [x] Worker deployed
- [x] Frontend deployed
- [x] Update REGISTRY.md statuses
- [x] Commit and push

## Phase 32: iOS App Store Planning (PRD-ios-app-store.md)
- [x] Write PRD-ios-app-store.md (Draft): product requirements, asset strategy, automated deployment, App Store metadata, privacy, phased delivery (Phases 0–7), success metrics
- [x] Update docs/TDD/cross-platform.md: Sign in with Apple technical scope, OTA updates, deep linking/universal links, error monitoring, versioning strategy, CI/CD pipeline, performance budgets, account deletion, web migration safety protocol
- [x] Add PRD to REGISTRY.md (status: Draft)
- [x] Add Phase 32 to TODO.md
- [x] Product owner review and approval → moved to Approved (2026-04-10)
- [x] Implementation safety assessment and rollback plan added to PRD

## Phase 33: iOS App Store — Phase 0A: Worker Changes
- [x] Fix oauth_states.next_url schema (comment → real migration)
- [x] Add Bearer token support to requireAuth middleware
- [x] Add Apple OAuth routes (login redirect, POST callback, JWT verification)
- [x] Update CORS to allow Authorization header
- [x] Add device_tokens table for push notifications
- [x] Add account deletion endpoint (DELETE /api/auth/account)
- [x] Add data export endpoint (GET /api/auth/export)
- [x] Write comprehensive tests for all new Worker routes (25 new tests, 82 total)
- [x] Deploy Worker
- [x] Commit and push

## Phase 34: iOS App Store — Phase 0B: Expo Project Scaffolding
- [x] Initialize Expo project in app/ directory (Expo SDK 54)
- [x] Configure Expo Router v6, NativeWind v4, TypeScript
- [x] Copy and verify lib/ files (correlations, healthMetrics, measurementPresets)
- [x] Create cross-platform API client (lib/api.ts) with Bearer + cookie dual-path
- [x] Set up app/assets/ directory structure
- [x] Copy Pages Functions proxy
- [x] Copy _headers for CSP
- [x] Verify web export compiles (1.08 MB JS bundle)
- [x] Commit and push

## Phase 35: iOS App Store — Phase 1: Auth & Navigation Shell
- [x] Implement AuthContext (SecureStore on native, cookies on web)
- [x] Login screen with Google OAuth (expo-auth-session / redirect)
- [x] Login screen with Sign in with Apple (expo-apple-authentication native, redirect web)
- [x] Auth gate in root layout
- [x] Tab navigator (Cats | Log | Compare)
- [x] Cat profile screen skeleton (cats/[id])
- [x] Settings screen with account deletion + data export
- [x] Verify web export deploys to Cloudflare Pages
- [x] Commit and push

## Phase 36: iOS App Store — Phase 2: Core Screens
- [x] Home screen (cat list, health status, notification bell, profile header)
- [x] CatProfile (3-tab layout: Health / Care / About)
- [x] AddEditCat: new cat (cats/new.tsx) and edit cat (cats/[id]/edit.tsx)
- [x] QuickAdd component (bottom sheet measurement logging)
- [x] MeasurementForm component (preset-based behavioral entry)
- [x] CatAvatar component (photo or emoji fallback, deceased overlay)
- [x] InsightsPanel component (health alerts from healthMetrics.ts)
- [x] Settings page with account deletion + data export
- [x] Commit and push

## Phase 37: iOS App Store — Phase 3: Charts
- [x] Victory Native XL + React Native Skia installed
- [x] CompareChart: functional data table with cat toggles, type selector, health badges (charts deferred to v1.1 — table view for v1.0)
> Remaining items tracked in Outstanding Work > iOS App > Charts

## Phase 38: iOS App Store — Phase 4: Remaining Screens & Native Features
- [x] Notifications screen (medication inbox with sections)
- [x] Wellness Guide screen (AAFP/WSAVA/ISFM content)
- [x] In Memoriam screen (cats/[id]/memorial.tsx)
- [x] Vet Export screen — full implementation with weight table, behavioral summary, correlations, confluence, methodology, Share/Print
- [x] Household screen — full implementation with member list, role badges, invite form, role management, member removal
- [x] Invite screen (token acceptance)
- [x] Deep linking: .well-known/apple-app-site-association created
> Remaining items tracked in Outstanding Work > iOS App > Native Features

## Phase 39: iOS App Store — Phase 5: Privacy, Polish & Store Prep
- [x] Privacy policy screen at /privacy (GDPR Articles 15-20, CCPA)
- [x] Privacy policy deployed at public URL: https://cat-tracker.pages.dev/privacy
- [x] App Store metadata: description.txt, keywords.txt, whats-new.txt, promotional-text.txt
- [x] Canonical app-description.md for store listing derivation
- [x] EAS config (eas.json) with build profiles + App Store Connect API key
- [x] App icon (1024x1024) — lavender cat with whiskers + jade health heart
- [x] Adaptive icon, splash icon, favicon generated from SVG source
- [x] Commit and push
> Remaining items tracked in Outstanding Work > iOS App > Polish

## Phase 1: Project Setup
- [x] Scaffold Worker project (Hono + TypeScript + wrangler.toml)
- [x] Scaffold Frontend project (React + Vite + Tailwind + React Router)
- [x] Create D1 database via wrangler CLI
- [x] Apply schema migration to D1 (local + remote)
- [x] Configure Pages → Worker API proxy

## Phase 2: Backend API
- [x] Implement GET/POST /api/cats
- [x] Implement GET/PUT/DELETE /api/cats/:id
- [x] Implement GET/POST /api/cats/:id/measurements
- [x] Implement DELETE /api/measurements/:id
- [x] Test all endpoints (verified against production)

## Phase 3: Frontend
- [x] Set up React Router routes
- [x] Home page: cat list + "Add Cat" button
- [x] Add/Edit Cat form page
- [x] Cat Profile page (header, info, chart)
- [x] Add Measurement form/modal
- [x] Weight chart component (Recharts line chart)
- [x] Measurement history table
- [x] Basic mobile-responsive layout

## Phase 4: Integration & Polish
- [x] Wire frontend to live API
- [x] Handle loading and error states
- [x] Basic form validation
- [x] Empty states (no cats, no measurements)

## Phase 5: Deployment
- [x] Deploy Worker to Cloudflare (cat-tracker-api.stevej-67b.workers.dev)
- [x] Deploy frontend to Cloudflare Pages (cat-tracker.pages.dev)
- [x] Verify end-to-end in production
- [x] Initial git commits with full working MVP

## Phase 6: Features & Enhancements (Sprint 1)

### Bugs & Polish
- [x] Fix: percentage values showing more than 1 decimal place in health summaries

### Quick Wins
- [x] PWA manifest.json — home screen installability
- [x] Quick-add floating button on home screen (cat selector + measurement in 2 taps)

### CSV Import
- [x] Backend: POST /api/import endpoint (parse CSV, bulk insert cats + measurements)
- [x] Frontend: Import page — file upload, preview table, confirm/cancel

### More Measurement Types
- [x] Add food intake (oz/day) measurement type to form + chart
- [x] Add water intake (oz/day) measurement type to form + chart
- [x] Cat profile tabs: Weight | Food | Water | All History

### Photo Upload
> **Completed** in Phase 26 (PRD-cat-photos.md) — R2 bucket, crop modal, CatAvatar component
- [x] Set up Cloudflare R2 bucket for cat photos
- [x] Backend: POST /api/cats/:id/photo endpoint → R2 upload, returns photo_url
- [x] Frontend: Photo upload UI on add/edit cat form
- [x] Display real photo in cat list + profile (fallback to emoji)

### Health Alerts — Phase 2
> Remaining items tracked in "Outstanding Work" section below
- [x] ~~Trend regression~~ → tracked in Outstanding Work (PRD-features-backlog)
- [x] ~~Ideal weight range~~ → tracked in Outstanding Work (PRD-features-backlog)
- [x] ~~"Due for weigh-in" badge~~ → tracked in Outstanding Work (PRD-ux-redesign 3C)

### Sharing
> **Superseded** by PRD-auth.md (Implemented) + PRD-household-sharing.md (Partial)
- [x] See PRD-auth.md — implemented in Phase 10
- [x] See PRD-household-sharing.md — Phase A implemented in Phase 24

## Phase 6b: Design Overhaul (docs/DESIGN.md)

### Foundation
- [x] Design doc written (docs/DESIGN.md)
- [x] Tailwind config: new color system (night/surface/lavender/amber/ink tokens)
- [x] index.css: dark base styles, glass-card class, slideUpFade animation, skeleton shimmer
- [x] index.html: add Plus Jakarta Sans from Google Fonts

### Navigation & Layout
- [x] BottomNav component (Home / Compare / Add tabs, fixed bottom, blur backdrop)
- [x] PageShell layout wrapper (padding bottom for nav, safe areas)
- [x] App.tsx: wrap all routes in PageShell, remove old header Import link

### Pages
- [x] Home page redesign (dark cards, staggered entrance, cat avatars with glow)
- [x] Cat profile redesign (hero section, amber stats, personal health language)
- [x] Comparison chart redesign (dark chart, gradient toggle pills)
- [x] Add/Edit cat form redesign (dark inputs, glass card)
- [x] Import page redesign (dark styling)
- [x] QuickAdd bottom sheet polish (dark surface-hi, blur backdrop)

### Chart Polish
- [x] WeightChart: dark grid, gradient line, glow dots, area fill
- [x] CompareChart: dark grid, same visual treatment

### Details
- [x] Health status badges: soft glow on urgent pulse
- [x] Skeleton loading states (replace plain "Loading..." text)
- [x] Entrance animations on list items (staggered slideUpFade)
- [x] Success micro-animation on measurement add

## Phase 6c: Health Signals & Behavioral Tracking

### Visual Health Hierarchy
- [x] Home cat cards: status-tinted borders/backgrounds, text badges for non-ok states
- [x] Home: sort cats by severity (urgent first)
- [x] CatProfile: more dramatic health alert visual treatment for urgent (pulsing border, larger footprint)
- [x] Update STATUS_COLORS in healthMetrics.ts to match design tokens (jade/honey/coral/rose)

### Behavioral Measurement Types
- [x] QuickAdd: add grooming, play, activity, vomiting, litter types with proper units
- [x] MeasurementForm: same new types
- [x] CatProfile: "Behavior" tab showing grooming/play/activity/vomiting/litter entries

### Contextual Health Guidance
- [x] healthMetrics.ts: add WATCH_ATTENTION, CONCERNING_ATTENTION, URGENT_VET_SIGNS arrays
- [x] CatProfile: "Pay attention to..." section for watch/concerning status
- [x] CatProfile: "Take to the vet NOW if..." section for concerning/urgent status

### Home Wellness Section
- [x] Home: add "Cat Wellness" section below cat list
- [x] Monthly self-check card (weigh, coat, gums, eyes, ears)
- [x] Normal vitals reference card
- [x] Urgent signs quick-reference (always call vet)


## Phase 7: Infrastructure
> Tracked in "Outstanding Work" section below
- [x] ~~GitHub Actions~~ → tracked in Outstanding Work (Infrastructure)
- [x] ~~PWA service worker~~ → tracked in Outstanding Work (Infrastructure)

## Phase 8: UX Simplification (PRD-ux-simplification.md)

### Docs
- [x] Move PRDs to docs/PRDs/ folder
- [x] Create PRD-ux-simplification.md
- [x] Update CLAUDE.md with PRD conventions

### Navigation & Home Screen
- [x] BottomNav: center button opens QuickAdd sheet (not /cats/new); re-label "Log"
- [x] PageShell: manage QuickAdd open/close state; pass onLog to BottomNav
- [x] QuickAdd: accept open/onClose props instead of self-managing; remove floating trigger button; fire measurementAdded custom event on success
- [x] Home: add "＋ Add a cat" dashed-card at bottom of cat list
- [x] Home: replace wellness accordion with single "Cat Wellness Guide →" button
- [x] Home: listen for measurementAdded event and re-fetch cats

### Wellness Guide Page
- [x] New page: frontend/src/pages/WellnessGuide.tsx (move accordion cards here)
- [x] Add /wellness route in App.tsx

### Simplified Measurement Presets
- [x] Create frontend/src/lib/measurementPresets.ts with preset definitions + getPresetLabel()
- [x] QuickAdd: use tap-to-select preset buttons for food/water/litter/grooming/activity/vomiting
- [x] MeasurementForm: same preset UI for behavioral types
- [x] History display: show label string (e.g. "Most") when unit === 'scale'

### Docs cleanup
- [x] Update README.md docs paths to reflect docs/PRDs/ move

## Phase 9: Health Visuals, Chart Expansion, Measurement UX (PRD refs)

### Health Status Emoji Dots (PRD-health-status-visuals.md)
- [x] Add STATUS_EMOJI to healthMetrics.ts
- [x] WeightChart: replace colored circles with emoji SVG text nodes
- [x] CompareChart: replace dots + legend colored circles with emoji

### Measurement UX Fixes (PRD-measurement-ux.md)
- [x] QuickAdd: replace horizontal pill row with <select> dropdown for type
- [x] measurementPresets.ts: fix litter labels/order (Not used · Straining · Loose/Diarrhea · Normal)
- [x] measurementPresets.ts: shorten grooming "Not grooming" → "None"

### Charts Expansion (PRD-charts-expansion.md)
- [x] CompareChart: add type selector; re-fetch + re-render on type change
- [x] CompareChart: scale-type Y axis shows preset labels; plain dots for non-weight
- [x] New MeasurementChart.tsx component for 0–3 scale types
- [x] CatProfile: show WeightChart on weight tab, MeasurementChart on food/water tabs, no chart on behavior/all tabs

### Killer App PRD (PRD-killer-app.md — status review)
- [x] P0 Vet export — implemented (PRD-vet-export.md, Phase 13)
- [x] P1 Daily check-in — implemented (PRD-daily-checkin.md, Phase 12)
- [ ] P2 Streak & consistency tracking — not started (specified in PRD-ux-redesign.md 3B)
- [ ] P3 Weigh-in reminders — not started (specified in PRD-ux-redesign.md 3C)
- [x] P4 Correlation insights — implemented (PRD-correlations.md, Phase 11)
- [x] P5 Household sharing — partial (PRD-household-sharing.md, Phase 24)
- [ ] P6 Shelter mode — not started
- [ ] P7 AI health narrative — not started (concept in PRD-ux-redesign.md 3D)

## Phase 12: Profile UX — Insights Panel & History Timeline (PRD-profile-ux.md)

- [x] InsightsPanel.tsx: single severity-tinted panel merging health alerts + correlation insights
- [x] Proactive correlation text: detected patterns shown immediately (no manual type selection)
- [x] Collapsible "Explore correlations" expander within Insights
- [x] History grouped by calendar day with headers (Today / Yesterday / Mon Jan 6 · N entries)
- [x] Default: last 14 days; "View N older entries" to reveal rest
- [x] History resets to recent window when type tab changes
- [x] Removed Trends tab from history tab bar

## Phase 11: Correlations (PRD-correlations.md)

- [x] New lib: correlations.ts (bucketByWeek, normalize, lagCorrelation, detectCorrelations, describeCorrelation, getHomeBadge)
- [x] New component: CorrelationChart.tsx (normalized dual-line chart, type selectors, pattern insight prose)
- [x] CatProfile: Trends tab (shows when 2+ measurement types available)
- [x] Home: correlation badge on cat cards for active predictive signals

## Phase 10: Auth — User Accounts & Data Isolation (PRD-auth.md)

### Schema
- [x] Add users table (id, email, display_name, avatar_url, oauth_provider, oauth_id)
- [x] Add sessions table (id, user_id, expires_at)
- [x] Add nullable user_id column to cats table

### Worker — Auth Routes
- [x] GET /api/auth/login?provider=google — redirect to OAuth consent
- [x] GET /api/auth/callback — exchange code, upsert user, create session, set cookie
- [x] POST /api/auth/logout — delete session, clear cookie
- [x] GET /api/auth/me — return current user

### Worker — Auth Middleware & Query Scoping
- [x] Auth middleware: validate session cookie, inject userId into context
- [x] Scope GET /api/cats to user_id
- [x] Scope POST /api/cats to user_id
- [x] Scope GET/PUT/DELETE /api/cats/:id to user_id
- [x] Scope GET/POST /api/cats/:id/measurements to user_id (via cat ownership)
- [x] Scope DELETE /api/measurements/:id to user_id
- [x] Scope POST /api/import to user_id

### Worker — Session Cleanup Cron
- [x] Add Cron trigger (0 3 * * *) to delete expired sessions

### Frontend — Auth
- [x] AuthContext: fetch /api/auth/me on mount; provide user, loading, logout()
- [x] /login page: "Sign in with Google" button
- [x] ProtectedRoute wrapper: redirect to /login if not authenticated
- [x] User avatar in BottomNav (or top corner): name + Sign out
- [x] First-login "claim existing cats" prompt

### Fixes (post-implementation bugs)
- [x] OAuth state: replaced cookie-based state with D1 oauth_states table (cookie was swallowed by opaque redirect in proxy)
- [x] Session cookie: proxy now reconstructs 3xx responses explicitly so Set-Cookie headers reach the browser
- [x] Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET Worker secrets
- [x] Register https://cat-tracker.pages.dev/api/auth/callback as authorized redirect URI in Google Cloud Console

## Phase 13: Vet Export, Input/Output Metrics, Profile UX Polish

### Vet Export (PRD-vet-export.md)
- [x] CatExportPage.tsx at /cats/:id/export — print-friendly white background
- [x] Cat info, weight summary table (last 15 entries with change deltas)
- [x] Behavioral tables: last 4 weeks with getPresetLabel human-readable values
- [x] Detected patterns section (owner prose)
- [x] "Print / Save as PDF" button (window.print())
- [x] Export buttons on CatProfile and CatHealthGuidance
- [x] Export uses vet-mode correlation descriptions with clinical differentials

### Input/Output Metric Framing (PRD-input-output-metrics.md)
- [x] Classify measurement types: INPUT_TYPES (food, water, grooming, activity, play) vs OUTCOME_TYPES (weight, vomiting, litter)
- [x] CorrelationChart constrained selectors: left = input, right = outcome
- [x] Graceful empty state if no input types logged

### CatHealthGuidance page (PRD-profile-ux.md continuation)
- [x] /cats/:id/health — dedicated health guidance page
- [x] Vet signs shown first for urgent/concerning; pay-attention list; contextual reassurance
- [x] "Export for vet" button in header

### UX polish
- [x] Cat sex field (Male/Female/Unknown) in add/edit form; stored in D1 (migration applied)
- [x] Correlation descriptions use gendered pronouns (his/her/their) based on sex
- [x] Remove autoFocus from QuickAdd weight input (keyboard no longer pops on open)
- [x] BottomNav simplified to 3 items (Cats | Log | Compare) — Log is now perfectly centered
- [x] Profile avatar moved from BottomNav to top-left of Home header with sign-out popover

## Phase 14: Login Splash Page (PRD-login-splash.md)
- [x] Hero section: cat emoji with radial glow, floating metric bubbles (9.4 lbs / ↗ stable)
- [x] Branded sparkline hint at health tracking
- [x] Value prop: "Know your cat's health trends before they become vet emergencies."
- [x] 3 feature rows: weight tracking, early warning patterns, vet-ready summaries
- [x] Sign-in button with gradient border; privacy note footer

## Phase 15: Correlation Descriptions Overhaul (PRD-correlation-descriptions.md)
- [x] Add typeATrend / typeBTrend / dataWeeks to CorrelationResult (fix direction bug)
- [x] detectTrend() — first-half vs second-half average comparison
- [x] Clinical annotation per pair: food/water/grooming/activity/vomiting → weight
- [x] describeCorrelation() mode param: 'owner' (plain language) vs 'vet' (clinical + differentials + stats)
- [x] Owner descriptions: pair-specific clinical context, gendered pronouns, confidence framing, early-warning note when isPredictive
- [x] Vet descriptions: r value, lag, dataWeeks, differentials by pair+direction
- [x] detectConfluence(): detects multi-pattern clusters (kidney/thyroid/DM; systemic illness)
- [x] InsightsPanel: shows confluence alert card above individual patterns
- [x] CorrelationChart: adds typeATrend/typeBTrend/dataWeeks to local result; catSex prop
- [x] CatExportPage: vet-mode descriptions; confluence note in amber card

## Phase 16: Delete Cat, Profile Clarity, Microchip ID PRD

### Delete cat (Edit page)
- [x] AddEditCat.tsx: import deleteCat; add deleting state; add handleDelete() with confirm dialog
- [x] AddEditCat.tsx: "Delete Cat" button at bottom of form — edit mode only; red destructive style
- [x] worker/routes/cats.ts: DELETE endpoint explicitly deletes measurements before cat (belt-and-suspenders alongside FK CASCADE)

### Profile clarity (PRD-profile-clarity.md — Approved + Implemented)
- [x] Write PRD-profile-clarity.md
- [x] Add PRD to REGISTRY.md (status: Approved → Implemented)
- [x] InsightsPanel.tsx: collapse patterns section by default into single toggle row
- [x] Collapsed header shows count badge ("N detected") and ⚠️ "Multiple signals" pill when confluence present
- [x] Merge "Explore measurement patterns" section into expanded patterns section (eliminates standalone third section)
- [x] Health alert section unchanged — always visible

### Microchip ID PRD (Draft — no implementation)
- [x] Write PRD-microchip-id.md covering: auto-generated temp IDs, partial unique index, same-user vs cross-user conflict resolution, CSV import upsert, open questions
- [x] Add PRD to REGISTRY.md (status: Draft)

## Phase 18: Security Hardening (PRD-security.md)

### Documentation
- [x] Create docs/SECURITY.md — principles, architecture model, known limitations
- [x] Create PRD-security.md — 8 findings (SEC-01 through SEC-08) with fixes
- [x] Update REGISTRY.md, CLAUDE.md with SECURITY.md references

### Implementation
- [x] worker/routes/auth.ts: SEC-01 — atomic OAuth state via DELETE...RETURNING
- [x] worker/routes/auth.ts: SEC-07 — session count cap (keep newest 20 per user)
- [x] worker/src/index.ts: SEC-02 — CORS locked to known origins
- [x] worker/src/index.ts: SEC-03 — security headers middleware (X-Content-Type-Options, X-Frame-Options, Referrer-Policy)
- [x] worker/routes/cats.ts: SEC-04 — field length validation on POST/PUT
- [x] worker/routes/measurements.ts: SEC-04 + SEC-05 — field length + type/unit/value validation
- [x] worker/routes/import.ts: SEC-04 + SEC-06 — field length + 1MB body size limit
- [x] frontend/public/_headers: SEC-03 — CSP, security headers for Pages SPA
- [x] frontend/pages/AddEditCat.tsx: SEC-08 — maxLength on all text inputs; MeasurementForm notes maxLength
- [x] Deploy worker + frontend

## Phase 19: Microchip ID (PRD-microchip-id.md)

### Documentation
- [x] PRD-microchip-id.md written, status updated to Approved

### Implementation
- [x] worker/db/schema.sql: add microchip_id column + partial unique index
- [x] Apply schema migration to remote D1 (column + index)
- [x] worker/routes/cats.ts: POST — generate temp ID if absent; conflict check for real IDs
- [x] worker/routes/cats.ts: PUT — accept microchip_id update; conflict check; privacy-preserving 409
- [x] worker/routes/import.ts: support optional 6th column (microchip_id) in CSV; match by chip before name
- [x] frontend/lib/api.ts: add microchip_id to Cat interface; ApiError class for structured errors
- [x] frontend/pages/AddEditCat.tsx: microchip_id field (blank if temp); 409 error handling with ApiError
- [x] frontend/pages/CatProfile.tsx: display microchip badge for real IDs (spaced formatting)
- [x] Deploy worker + frontend

## Phase 28: UX Redesign (PRD-ux-redesign.md)

### Documentation
- [x] Analyze 5 screenshots from vet practice pet management app
- [x] Write PRD-ux-redesign.md: competitive analysis, 5 design proposals, 5 killer app promotions
- [x] Add PRD to REGISTRY.md (status: Draft)

### Implementation (2A/2B/2C/2D — 2026-03-07)
- [x] 2A: Full-bleed hero photo on CatProfile (~42vh, gradient overlays, name/weight over gradient)
- [x] 2A: Camera button with overlaid file input (PWA-safe) + remove photo button in hero
- [x] 2B: is_neutered INTEGER column added to cats table + D1 migration applied
- [x] 2B: Worker routes/cats.ts reads/writes is_neutered in POST + PUT
- [x] 2B: Cat interface in api.ts includes is_neutered; CARE_TYPE_ICONS map exported
- [x] 2B: AddEditCat.tsx adds neuter status selector (Neutered/Spayed / Intact / Unknown)
- [x] 2B: CatProfile About tab shows structured icon-prefixed detail rows (breed/sex/neuter/age/weight/microchip)
- [x] 2C: CARE_TYPE_ICONS map (flea/heartworm/pill/vaccine/supplement/dental/exam/bloodwork/surgery/other)
- [x] 2C: MedicationFormPage: added dental/exam/bloodwork/surgery types; fixed Annual exam preset type
- [x] 2C: MedicationFormPage: renamed "Add Medication" → "Add Care Item" title and button
- [x] 2C: CatProfile: MedicationsSection → CareScheduleSection with type emoji icons per row
- [x] 2C: NotificationsPage: DoseCard shows care type icon before cat/med name
- [x] 2D: CatProfile 5-tab measurement system → 3-tab top-level: Health / Care / About
- [x] 2D: Health tab: InsightsPanel + chart + MeasurementForm + history timeline
- [x] 2D: Care tab: CareScheduleSection + "View all notifications" link
- [x] 2D: About tab: icon detail rows + notes + Edit profile button
- [x] 3A: Daily Check-In — implemented separately (PRD-daily-checkin.md, Phase 12)
> Remaining 2E, 3B–3E tracked in Outstanding Work section below

---

## Phase 26: Cat Photos Implementation (2026-03-07)

### Infrastructure
- [x] Create R2 bucket `cat-tracker-photos` with public access (pub-40305f88ebb54339b47a48224f195f92.r2.dev)
- [x] worker/wrangler.toml: add [[r2_buckets]] binding
- [x] worker/src/types.ts: add PHOTOS: R2Bucket to AppEnv

### Backend
- [x] worker/src/routes/cats.ts: POST /api/cats/:id/photo (multipart, validate, R2 put, D1 update)
- [x] worker/src/routes/cats.ts: DELETE /api/cats/:id/photo (R2 delete, D1 null)
- [x] frontend/public/_headers: update CSP img-src with R2 public domain + blob:

### Frontend
- [x] frontend/src/lib/api.ts: uploadCatPhoto(), deleteCatPhoto()
- [x] frontend/src/components/CatAvatar.tsx: new reusable component
- [x] frontend/src/components/CropModal.tsx: new crop/zoom modal (Canvas API)
- [x] frontend/src/pages/AddEditCat.tsx: photo slot + file picker + crop flow
- [x] frontend/src/pages/CatProfile.tsx: tappable avatar with action sheet
- [x] frontend/src/pages/Home.tsx: replace emoji div with CatAvatar
- [x] frontend/src/pages/CatExportPage.tsx: photo in print header

### Docs + Deploy
- [x] Update PRD-cat-photos.md status to Implemented
- [x] Update REGISTRY.md status to Implemented
- [x] Update docs/TDD.md with R2 bucket and photo routes
- [x] Deploy worker
- [x] Deploy frontend

## Phase 27: Test Suite + CropModal Bug Fix (2026-03-07)

### Testing infrastructure
- [x] docs/TESTING.md: strategy, tooling, directory structure, naming conventions, patterns
- [x] worker/vitest.config.ts: defineWorkersConfig with wrangler.toml; vitest downgraded to ^3.2.4 for pool compatibility
- [x] worker/package.json: add test + test:watch scripts
- [x] worker/src/__tests__/helpers.ts: TEST_SCHEMA, applySchema(), clearDb(), seedUser(), seedSession(), authedHeaders()
- [x] frontend/vitest.config.ts + vitest.setup.ts: jsdom environment, @testing-library/jest-dom
- [x] frontend/package.json: add test + test:watch scripts + devDependencies
- [x] frontend/tsconfig.json: exclude src/__tests__ from tsc (avoids noUnusedLocals errors in test files)

### Worker tests (57 passing)
- [x] worker/src/__tests__/lib/medications.test.ts: generateDoses (daily/twice_daily/weekly/monthly/custom), windowEnd90 (13 tests)
- [x] worker/src/__tests__/lib/household.test.ts: ROLE_LEVEL, hasRole, ensureHousehold (create/idempotent/null-name/migration), getCatRole (legacy/shared/no-access/nonexistent) (13 tests)
- [x] worker/src/__tests__/routes/cats.test.ts: auth guard, GET/POST/GET:id/PUT/DELETE (16 tests)
- [x] worker/src/__tests__/routes/measurements.test.ts: GET/POST/DELETE with validation and auth (15 tests)

### Frontend tests (52 passing)
- [x] frontend/src/__tests__/lib/healthMetrics.test.ts: empty/single/stable/watch/concerning/urgent/peakLoss/period/sort/direction (11 tests)
- [x] frontend/src/__tests__/lib/correlations.test.ts: bucketByWeek/normalize/lagCorrelation/detectTrend/detectCorrelations (18 tests)
- [x] frontend/src/__tests__/lib/measurementPresets.test.ts: PRESET_TYPES/PRESETS/getPresetLabel/getPresetTicks (12 tests)
- [x] frontend/src/__tests__/components/CatAvatar.test.tsx: render/emoji-fallback/sizes/border/className/error-hide (7 tests)
- [x] frontend/src/__tests__/components/CropModal.test.tsx: data-URL behavior/no-blob/buttons/cancel (4 tests)

### CropModal bug fix
- [x] frontend/src/components/CropModal.tsx: switch from URL.createObjectURL() (blob: URL — ERR_ACCESS_DENIED) to FileReader.readAsDataURL() (data: URL — no security/timing issues)

### Process
- [x] CLAUDE.md Execution Loop: add step 4 (Run tests before deploy); add test failure modes to common pitfalls
- [x] Deploy frontend (CropModal fix)

---

## Phase 25: Email infra docs + Cat Photos PRD (2026-03-07)

- [x] Update all MailChannels references across docs to Resend + noreply@01j.me (PRD-household-sharing.md, PRD-medication-reminders.md, PRD-features-backlog.md, REGISTRY.md)
- [x] Add Email infrastructure section to CLAUDE.md
- [x] Write PRD-cat-photos.md (Draft): R2 storage, canvas crop/zoom UI, CatAvatar component, display specs for all locations, API design, security considerations, phased implementation plan
- [x] REGISTRY.md: add PRD-cat-photos.md entry + detail block; mark PRD-features-backlog.md §1a as superseded
- [x] PRD-features-backlog.md §1a: collapse to superseded pointer

---

## Phase 24: Household Sharing Implementation (2026-03-07)

### Backend
- [x] schema.sql: households + household_members tables; household_id on cats; next_url on oauth_states
- [x] D1 migration applied to remote
- [x] lib/household.ts: ensureHousehold() lazy migration, getCatRole(), hasRole(), ROLE_LEVEL
- [x] lib/email.ts: MailChannels sendEmail() utility
- [x] routes/household.ts: GET/PUT /api/household, GET /api/household/list, full invite CRUD, member management, public preview endpoint
- [x] routes/cats.ts: all operations scoped to household membership; role gates (editor+ for writes)
- [x] routes/measurements.ts: scoped to household membership; contributor+ for writes
- [x] routes/import.ts: set household_id on created cats
- [x] routes/auth.ts: next_url in oauth_states; claim-cats migrates to household
- [x] index.ts: household routes registered; cron expiry for stale invites
- [x] Deploy worker

### Frontend
- [x] api.ts: Cat interface adds household_id + household_name; household types + API functions
- [x] HouseholdPage.tsx: members, pending invites, invite form, rename
- [x] InvitePage.tsx: public accept/decline page with login redirect for unauthenticated users
- [x] Home.tsx: household settings link in profile popover; household labels on multi-household cat cards
- [x] App.tsx: /household and /invite routes
- [x] Deploy frontend

### Docs
- [x] REGISTRY.md: update status to Implemented
- [x] PRD-household-sharing.md: update status to Implemented

---

## Phase 23: Household Sharing PRDs (2026-03-07)

- [x] Write PRD-household-sharing.md (Draft): household model, 4-role permission matrix, invite flow, migration strategy, API endpoints, security considerations, phased implementation plan
- [x] Add PRD-household-sharing.md to REGISTRY.md (status: Draft)
- [x] Update PRD-household-sharing.md: replace Open Questions with Resolved Decisions (7 product owner decisions documented)
- [x] Write PRD-household-sharing-phase2.md (Draft): ownership transfer, household deletion, cat migration, audit log, household-wide medication notifications, confirmation dialogs
- [x] Add PRD-household-sharing-phase2.md to REGISTRY.md (status: Draft)

## Phase 22: Household Sharing PRD (2026-03-07)

- [x] Write PRD-household-sharing.md (Draft): household model, 4-role permission matrix, invite flow, migration strategy, API endpoints, security considerations, phased implementation plan
- [x] Add to REGISTRY.md (status: Draft)

---

## Phase 21: Medication Reminders — Phase A Implementation (2026-03-07)

### Backend
- [x] schema.sql: add medications + medication_doses tables (with UNIQUE on med_id+due_at for idempotent cron)
- [x] Apply migration to remote D1
- [x] worker/routes/medications.ts: GET/POST/PUT/DELETE /api/medications, dose generation (90-day forward window), batched INSERT OR IGNORE
- [x] worker/routes/medications.ts: GET /api/notifications (overdue/due-today/upcoming-7d/refill alerts)
- [x] worker/routes/medications.ts: POST /api/doses/:id/administer, POST /api/doses/:id/skip
- [x] worker/index.ts: register medication routes + extend cron to roll 90-day dose window

### Frontend
- [x] api.ts: Medication + MedicationDose + NotificationInbox types + API functions
- [x] NotificationsPage.tsx: inbox with Overdue/Due Today/Upcoming sections, Mark Given/Skip buttons
- [x] MedicationFormPage.tsx: add/edit form with preset picker, frequency/schedule fields
- [x] CatProfile.tsx: Medications section (active meds with next due date, overdue indicator, Add button)
- [x] Home.tsx: notification bell with overdue+due-today badge count in header
- [x] App.tsx: /notifications, /cats/:id/medications/new, /medications/:id/edit routes

### Deploy + docs
- [x] Deploy worker
- [x] Deploy frontend
- [x] Update REGISTRY.md status to Implemented

---

## Phase 20: Medication Reminders PRD (2026-03-07)

### Documentation only — do not implement until Approved
- [x] Write PRD-medication-reminders.md (Draft): medication schedule model, dose records, 90-day materialization strategy, in-app notification inbox, push notifications (VAPID/Web Push), preset medications, full API spec, phased implementation plan (A-D)
- [x] Add PRD-medication-reminders.md to REGISTRY.md (status: Draft)
- [x] Replace all "Sprint X" Last Updated values in REGISTRY.md with precise git-derived timestamps

---

## Phase 17: Authorization Fix + Documentation Overhaul

### Security fix — ownership scoping for mutations
- [x] cats.ts PUT: change ownership check from `(user_id = ? OR user_id IS NULL)` to `user_id = ?`
- [x] cats.ts DELETE: same fix — owner only
- [x] measurements.ts POST: cat ownership check requires `user_id = ?` (not orphaned)
- [x] measurements.ts DELETE: JOIN ownership check requires `c.user_id = ?` (not orphaned)
- [x] Read endpoints (GET cats/:id, GET measurements) intentionally retain `OR user_id IS NULL` for orphaned cat visibility

### Documentation
- [x] Create docs/API.md — full API spec: all endpoints, request/response shapes, status codes, authentication, authorization model, orphaned cat rules, CORS note, Worker env bindings
- [x] Overhaul docs/TDD.md — bring current: full schema with all columns (sex, user_id), all routes including auth/export/health, complete component/lib file list, all frontend routes, key design decisions section, auth flow, QuickAdd flow, correlation engine description
- [x] CLAUDE.md: replace "Working Style" with formal Execution Loop (7 ordered steps); remove stale PRD status table; add API.md to docs references
- [x] Deploy worker with security fixes

## Phase 29: Accessibility & Usability Implementation (2026-03-07)

### Phase A Usability (zero-risk wins)
- [x] Create frontend/src/components/ScrollToTop.tsx + wire into App.tsx
- [x] DailyCheckin.tsx: disabled submit button always says "Log Check-In"; contextual hint below when disabled
- [x] MeasurementForm.tsx: actionable error messages ("Couldn't save. Check your connection and try again.")
- [x] MeasurementForm.tsx: show "Saved!" flash for 1s before closing panel

### Phase A Accessibility (zero-visual-impact)
- [x] frontend/src/index.css: add :focus-visible ring (2px brand lavender, offset 2px)
- [x] MeasurementForm.tsx: add htmlFor/id to all label-input pairs
- [x] AddEditCat.tsx: add htmlFor/id to all label-input pairs (field() helper + inline labels)
- [x] DailyCheckin.tsx: add htmlFor/id to all label-input pairs
- [x] MedicationFormPage.tsx: add htmlFor/id to all label-input pairs (12 pairs)
- [x] DailyCheckin.tsx: add role="status" to save banner; role="alert" to error; aria-busy on submit
- [x] MeasurementForm.tsx: role="alert" on error div; role="status" on saved flash; aria-busy on save buttons
- [x] InsightsPanel.tsx: aria-expanded on patterns toggle + explore toggle; aria-controls pointing to panel IDs
- [x] WellnessGuide.tsx: aria-expanded on accordion cards toggle buttons
- [x] CatProfile.tsx: role="tablist"/role="tab"/aria-selected on profile tabs (Health/Care/About) + chart sub-tabs

### Phase B Usability (interaction model)
- [x] MeasurementForm.tsx: preset buttons — first tap selects (no save); "Save [Type] Observation" button appears; second tap deselects
- [x] CatProfile.tsx: two-step inline delete confirmation (Cancel/Delete buttons replace Delete link)
- [x] CatProfile.tsx: back button navigate('/') → navigate(-1) with fallback
- [x] CatExportPage.tsx: back nav → navigate(-1) with fallback

### Phase B Accessibility (text and touch targets)
- [x] Replace all text-[10px] with text-xs across all files (31 instances) via sed
- [x] DailyCheckin.tsx: preset buttons min-h-[44px] (was 34px)
- [x] MeasurementForm.tsx: × close button min 44px tap target (minWidth/minHeight 44px)

### Phase C Accessibility (color independence)
- [x] DailyCheckin.tsx + MeasurementForm.tsx: add "! " prefix to concern-tier preset buttons
> Remaining items tracked in Outstanding Work > Accessibility Phase C

### Phase C Usability (state & hierarchy)
> Tracked in Outstanding Work > Usability Phase C

### Deploy & docs
- [x] Run frontend tests (63 passing)
- [x] Deploy frontend (https://d73ec733.cat-tracker.pages.dev)
- [x] Update REGISTRY.md status to Partial for both PRDs
- [x] Commit + push

---

## Phase 14: PRD Writing — Accessibility and Usability
- [x] Audit codebase: aria attributes, label associations, touch targets, text sizes, color usage, scroll behavior
- [x] Write PRD-accessibility.md (Draft): color independence, touch targets, screen reader support, focus visibility, text size
- [x] Write PRD-usability.md (Draft): scroll-to-top, preset save model, disabled states, delete confirmation, back nav, loading/empty states
- [x] Add both PRDs to REGISTRY.md

## Phase 13: Veterinary Evidence Base (PRD-evidence-base.md)
- [x] Update PRD status to Implemented in REGISTRY.md
- [x] Create docs/research/README.md — sourcing principles and process
- [x] Create docs/research/weight-thresholds.md — full citations for each numeric threshold
- [x] Create docs/research/behavioral-indicators.md — sources for behavioral signal lists
- [x] Create docs/research/feline-resources.md — curated reference directory
- [x] Update healthMetrics.ts inline comments with specific citations
- [x] Add Methodology section to CatExportPage.tsx (vet export footer)
- [x] Add source attribution footer to WellnessGuide.tsx
- [x] Update CLAUDE.md — health metrics section + "What NOT to do"
- [x] Verify README.md docs/research/ reference is in place
- [x] Deploy frontend

## Phase 12: Daily Check-In (PRD-daily-checkin.md)
- [x] Create DailyCheckin.tsx — all measurement types on one screen, unselected = not logged, hourly date/time picker
- [x] Update BottomNav — center "Log" button navigates to /checkin; remove onLog prop
- [x] Update PageShell — remove QuickAdd state and import (QuickAdd retired)
- [x] Add /checkin route to App.tsx
- [x] Write tests: DailyCheckin component (11 tests)
- [x] Fix pre-existing worker test failure: is_neutered column missing from helpers.ts TEST_SCHEMA
- [x] Deploy frontend
- [x] Mark PRD-daily-checkin.md Implemented in REGISTRY.md

## Phase 30: Weight Alert Sensitivity (PRD-weight-alert-sensitivity.md)

### Algorithm changes (frontend/src/lib/healthMetrics.ts)
- [x] Add percentile90() helper and referencePeak to HealthAssessment interface
- [x] Add skipped field to PeriodHealth interface
- [x] Interval gate: skip rate classification for measurements < 5 days apart
- [x] Noise floor: skip alerts for changes < 0.5% of previous weight
- [x] Use referencePeak (90th pct of last 180 days) instead of peakWeight for peakLossPct
- [x] Filter skipped periods from worstPeriod in buildSummary()
- [x] Update peak-loss copy to use "recent weight" language

### Copy + UI
- [x] InsightsPanel: update "below peak" → "below recent weight" copy
- [x] WeightChart: no status emoji on skipped/noise-floor dots (handled via status: ok)
- [x] CatExportPage: update methodology section for new peak reference

### Tests + docs
- [x] Add new test cases to healthMetrics.test.ts
- [x] Update docs/research/weight-thresholds.md with engineering decisions

### Deploy
- [x] Run frontend tests
- [x] Build and deploy frontend

## Phase 31: In Memoriam — Deceased Cat (PRD-deceased-cat.md)

### Database
- [x] Add deceased_at and memorial_note columns to schema.sql
- [x] Run db:migrate:local (remote: run manually per deploy instructions)

### Worker API
- [x] GET /api/cats: add ?status=active|memorial|all filter
- [x] PUT /api/cats/:id: accept deceased_at + memorial_note, side-effect deactivate medications + delete future doses
- [x] Verify /notifications query filters is_active=1 (existing, confirmed)

### Frontend: api.ts
- [x] Add deceased_at, memorial_note to Cat interface
- [x] Update getCats() to accept optional status param

### Frontend: pages
- [x] Home.tsx: use getCats('all'), split active/memorial, render In Memoriam section
- [x] AddEditCat.tsx: add "passed away" link + bottom sheet for deceased marking
- [x] AddEditCat.tsx: add "restore" link for already-deceased cats
- [x] MemorialPage.tsx: new page (hero, note, life summary, collapsible health record)
- [x] App.tsx: add /cats/:id/memorial route

### Tests + deploy
- [x] Worker TEST_SCHEMA updated with deceased_at + memorial_note columns
- [x] Run worker tests (57/57 passing)
- [x] Run frontend tests (85/85 passing)
- [x] Deploy worker
- [ ] Deploy frontend (requires manual wrangler auth)


---

## Outstanding Work

> Consolidated 2026-04-11. Single source of truth for all unfinished work.
> Items appear in exactly one place — check here first before adding new tasks.

---

### Web App — Partial PRD Remaining Work

#### Accessibility Phase C — Color Independence (PRD-accessibility.md)
- [ ] CompareChart.tsx: stroke dash patterns (solid vs dashed) as second per-cat differentiator
- [ ] InsightsPanel.tsx: STATUS_LABEL text badge always alongside STATUS_EMOJI

#### Usability Phase C — State & Hierarchy (PRD-usability.md)
- [ ] Shared `<LoadingShell>` component for consistent loading states
- [ ] Empty state improvements (CatProfile no-measurement call-to-action)
- [ ] CatProfile health status visible without scrolling on 375px screen

#### Household Sharing Phase B — Polish & Notifications (PRD-household-sharing.md)
- [ ] Custom ConfirmDialog component for role changes (replace browser `confirm()`)
- [ ] Custom ConfirmDialog component for member removal (replace browser `confirm()`)
- [ ] Invitation reminder email: auto-resend via Resend after 3 days
- [ ] Email notification to Admins when someone accepts an invite
- [ ] Email notification to removed member

#### Medication Reminders Phase B — Web Push (PRD-medication-reminders.md)
- [ ] Generate VAPID key pair; store as Worker secrets
- [ ] Create `push_subscriptions` table in schema.sql
- [ ] Service worker (sw.ts) with push + notificationclick handlers
- [ ] Notification permission request flow (opt-in UI)
- [ ] Worker: `GET /api/push/vapid-key`, `POST /api/push/subscribe`, `DELETE /api/push/subscribe`
- [ ] Worker: extend cron to send push notifications for due/overdue doses
- [ ] Add second cron trigger at 15:00 UTC for evening dose coverage

#### Medication Reminders Phase C — Email Fallback (PRD-medication-reminders.md)
- [ ] Send overdue-dose email via Resend when no push subscription exists
- [ ] Notification preferences page (opt out of email)

#### Medication Reminders Phase D — Refill Tracking (PRD-medication-reminders.md)
- [ ] Refill alert logic in cron (check doses_remaining vs refill_alert_days)
- [ ] doses_remaining management UI on medication edit form
- [ ] Refill alert cards in notification inbox

#### App Settings Phase C — Cross-Device Sync (PRD-app-settings.md)
- [ ] D1 `user_preferences` column (JSON blob) on users table
- [ ] Sync theme preference to D1 on save; read on sign-in

#### Features Backlog — Remaining (PRD-features-backlog.md)
- [ ] Trend regression: rolling slope overlay on chart
- [ ] Ideal weight range: per-cat target min/max, shaded band on chart

### Web App — New Features (PRD-ux-redesign.md)

- [ ] 3B: Streak & consistency tracking (HIGH — streak badges, home card, calendar heatmap, milestones)
- [ ] 3C: Weigh-in reminders — `weigh_in_interval_days` per cat, "Due for weigh-in" badge (MEDIUM)
- [ ] 3D: AI Health Narrative via Claude API (MEDIUM — needs separate detailed PRD)
- [ ] 2E: Photo gallery/timeline (LOW — significant scope)
- [ ] 3E: Vet Integration two-way data (FUTURE — concept only)

### iOS App — Deferred to v1.1 (PRD-ios-app-store.md)

#### Charts (Phase 3)
- [ ] Victory Native XL chart rendering (WeightChart, MeasurementChart, CorrelationChart)
- [ ] Chart time range selector + swipe navigation (PRD-chart-time-navigation.md, Draft)
- [ ] Web bundle size measurement for Skia WASM; platform split if needed

#### Native Features (Phase 4)
- [ ] Push notification registration + delivery via Expo push service (APNs key D4TLDX697M ready)
- [ ] CSV import via expo-document-picker
- [ ] PDF vet export via expo-print (current: text share works)
- [ ] Medication form screen (new/edit from iOS app — web version works)

#### Polish (Phase 5)
- [ ] Sentry error monitoring (account needed)
- [ ] VoiceOver accessibility audit
- [ ] Performance profiling (startup time, chart rendering)
- [ ] Automated screenshot capture script (xcrun simctl)
- [ ] Dark/light/system theme toggle in iOS app (web version works)

#### Submission (Phases 6-7)
- [x] Apple Developer Program enrollment (Team ID: UR8VJZL4LG)
- [x] EAS account creation + Apple Developer linking (@smj10j/whisker-health)
- [x] App Store Connect app record (ID: 6762031793, name: Whisker Health)
- [x] Google Cloud Console iOS OAuth client ID + redirect URI
- [x] Apple Developer portal: Service ID (me.01j.whisker.web), Sign In key (9U9V7Z7986), APNs key (D4TLDX697M)
- [x] Worker secrets: APPLE_SERVICE_ID, APPLE_PRIVATE_KEY, APPLE_TEAM_ID, APPLE_KEY_ID
- [x] App Store Connect API key for automated submission (AN6N75VF8R)
- [x] Production build + TestFlight submission
- [x] TestFlight beta testing (in progress)
- [ ] App Store review submission

### Infrastructure
- [ ] GitHub Actions: auto-deploy Worker + Pages on push to main
- [ ] PWA service worker + offline measurement queueing
