# PRIMORA — Master Product Roadmap

PRIMORA is the renamed continuation of Church Media Studio 1.5.1. This roadmap extends the existing Electron/Vite/React application; it does not authorize replacing working modules or changing existing user-data keys.

## Product principles
- Preserve current Bible, hymns, songs, presentations, media library, service planner, lower thirds, stage views, recording, NDI and OBS workflows.
- Offline-first core operation; no mandatory subscriptions or paid AI APIs.
- Optional heavy workloads (local AI, advanced effects, speech recognition) load on demand and must have low-resource modes.
- Separate Preview and Live; never change the public output through AI or voice without operator confirmation.
- Keep existing localStorage/database identifiers during migrations so existing content remains available.
- Check source-data completeness and redistribution licences before bundling Bible translations.

## Workspace architecture
1. Control Room: unified Live/Next preview, universal search, service queue, quick controls, NDI/OBS and recording status.
2. Presentation Studio: slide editor, templates, transitions, layers, multi-display output, background effects and graphics.
3. Bible & Worship: Bible translations and importers, language catalogue, parallel Bible, bookmarks, notes, hymns, songs, chord sheets and set lists.
4. Media & Production: media library, video/audio tools, lower thirds, OBS integration, NDI routing, recording and production scenes.
5. Stage & Remote: confidence monitor, speaker notes, timers, QR pairing and local-network remote control.
6. AI & Accessibility: offline speech-to-text, voice commands, optional local Ollama assistant, captions and translation helpers.
7. Church Management: service planner, calendar, reusable service templates, volunteers, events, announcements and multi-campus configuration.
8. System & Developer: updates, backups, recovery, diagnostics, permissions, plugin APIs and extension tools.

## Feature delivery phases
- Phase 1: PRIMORA rebrand, compatibility checks, Control Room and universal navigation.
- Phase 2: Smart Background Engine, preview/live workflow and presentation improvements.
- Phase 3: Bible import pipeline, translation catalogue, licence metadata and offline packs.
- Phase 4: worship/music workflow and service queue.
- Phase 5: Stage Views and local-network PRIMORA Remote.
- Phase 6: OBS/NDI production improvements and reliability monitoring.
- Phase 7: offline voice control and optional local AI.
- Phase 8: captions, translation and accessibility.
- Phase 9: church calendar, volunteer and multi-campus tools.
- Phase 10: graphics, video utilities, plugins, diagnostics, backups and release QA.

## Acceptance criteria
- Existing user data and core modules remain intact.
- Every new module has a clear status: implemented, partial, planned or unavailable.
- Build and smoke tests pass before a release is called ready.
- NDI, OBS, recording, multi-display and installer changes receive separate integration tests.
- The 1,000+ Bible-language target is a catalogue goal, not a claim that 1,000 complete, redistributable Bibles already exist.
