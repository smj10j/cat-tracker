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
- Note a feed, a dose or a weight. A repeated key counts once; a cat fed since Aura last looked, or a dose already given, is not noted again.
- Take back, within ten minutes, only what was noted with that key. A dose taken back returns the supply and the next due date.

Requests and answers: docs/API.md § Aura.

## Decisions

- **A feed from Aura is a measurement of its own type, `fed`.** A `food` entry says how much was eaten; a tap doesn't know that, and a made-up "All" would hide a real loss of appetite from the trends. `fed` shows in the history and enters no trend, correlation or vet export. It isn't offered in the apps' forms.
- **In the other direction,** a `food` entry above "None" counts as fed.
- **Medicine** is every active scheduled care item except vaccine, exam, dental, bloodwork and surgery. As-needed items have no schedule, so they aren't in the day; a dose logged for one in the apps is a record there, not something due here.
- **One table, `aura_entries`,** holds each key for a week, so that a repeat is known and only Aura's own entries can be taken back.

## Not in it

Skipping or snoozing a dose, changing a medicine, history, photos, who did it.
