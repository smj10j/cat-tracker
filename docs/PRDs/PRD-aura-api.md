# PRD: A Narrow API for Aura

| | |
|---|---|
| **Status** | `Implemented` |
| **Created** | 2026-12-26 |
| **Related** | docs/API.md § Aura, docs/SECURITY.md |

## Problem

Aura, a private home screen of the owner's, should show whether each cat has been fed and which medicine is due, and note a feed, a dose or a weight with one tap. A session here is a whole person, who may also edit and delete: too much to give another program.

## What it gets

One token and one path prefix, `/aura/v1/`, on the Worker. The token opens that and nothing else; no session opens it. It is about one household, named in a setting. Without both settings the prefix answers like any path that isn't there.

- Read the day: feeds of the last 36 hours, the last weight, doses due from 36 hours ago to 24 hours ahead.
- Read a cat's photo, as the apps show it in a circle.
- Note a feed, a dose or a weight. A repeated key counts once; a cat fed since Aura last looked, or a dose already given, is not noted again.
- Skip a dose or care item, or snooze it for up to a day, as the apps' own buttons do.
- Take back, within ten minutes, only what was noted with that key. A dose taken back returns the supply and the next due date.

Requests and answers: docs/API.md § Aura.

## Decisions

- **A feed from Aura is a `food` entry of "All"** (value 3, unit `scale`), the same as one logged in the apps: it shows in the Food tab's chart and history on both platforms. Owner's decision, 2026-12-26, replacing the first design, a type of its own (`fed`), which the iOS history had no tab for. What it costs: a tap doesn't know how much was eaten, so it enters the food trend, the correlations and the vet export as "All"; a cat that ate less should be logged in the apps instead, or corrected there.
- **In the other direction,** a `food` entry above "None" counts as fed. So does a `fed` entry from the first design; its label stays in the shared constants so that such a row still reads "Fed · Yes" in the web history.
- **Medicine** is every active scheduled care item except vaccine, exam, dental, bloodwork and surgery. As-needed items have no schedule, so they aren't in the day; a dose logged for one in the apps is a record there, not something due here.
- **The photo goes through this door, and the bucket's public address is never handed out.** Owner, 2026-12-26: "update the API for Whisker Health to pull in the actual profile photo for each cat and then have Aura display the actual photo of the cat", with the crop the apps show. The crop is made when a photo is saved, so the stored picture is the cropped one and a circle around it is what the apps draw. The day has a mark for each photo, so Aura asks for one only when it changed.
- **Skip and snooze** (owner approved, 2026-12-30). The day says it can (`can`), so either side can be installed first; skipped doses are listed apart from `medicine`, where an older reader would show them as due. Taking a snooze back puts the last push time back, and never loses a reminder: see docs/API.md § Aura. No schema change: the time a dose was put off until, and its push before that, are kept in `aura_entries`.
- **One table, `aura_entries`,** holds each key for a week, so that a repeat is known and only Aura's own entries can be taken back.

## Not in it

A reason for a skip, changing a medicine, history, more than the one photo, who did it.
