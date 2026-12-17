# Known gaps and verification status

## Verified on this machine (Windows 11, Node 24)

- `npm test`: 48 unit tests pass (wikilink/frontmatter/tag parsing, classifier, link index + graph building, HTML→Markdown readability, search ranking, prompt variables, Drive sync planner, LLM refinement with a fake fetch).
- `npm run build`: type-check clean, production build and PWA service worker generated.
- Web app run in the browser preview and exercised: sample vault, force graph (select/highlight, filter UI, options), inbox cards with Accept / Accept all, library and folder tree, item view with wikilinks, backlinks and local graph, prompt variables, Ctrl+K search, mobile layout (375 px) with tab bar.
- Capture pipeline run in the browser: pasted prompt, pasted note, link (CORS fallback saves link only with a warning), web clip with a stubbed fetch (readability + classification), and a real generated PDF (pdf.js worker extracted text, original stored, classified as Business/Finance).
- `npx cap add android` generated the native Android project.
- **Windows build**: `Mindvault Setup 0.1.0.exe` (NSIS, 120 MB) and `Mindvault-0.1.0-win.zip` (166 MB) were produced. The packaged `Mindvault.exe` was launched and driven over the debugging port: it serves the UI (Inbox screen rendered), the preload bridge reports `electron`, the CORS-free page fetch returns real HTML from example.com, and loopback/LAN addresses are refused. The installer itself was **not run** (installing would change this machine); only its build succeeded.
- **Phone pairing, end to end, on the packaged Windows app:** pairing switched on, QR and link shown, LAN server answered with the token only (401 without), a browser opened the pairing link over plain http, paired itself, pulled 12 items including a 6.5 MB PDF original, pushed a new note back, and bad items were rejected. The browser clipper endpoint accepted a full page and a text selection and refused a wrong token. Test items were removed afterwards and pairing was switched off. Run from a desktop browser on the same machine, not from a real phone.
- `npm test`: 81 tests pass (adds pairing, sync protocol, share parsing, desktop server). On this slow machine vitest sometimes reports one worker start-up timeout; the tests themselves pass.

- **v0.2 features, verified in the browser preview**: dashboard, collections (built-in and saved), prompt toolbox (remembered variables, model usage counts, quick copy), prompts page, PDF reader with page highlights saved with the item, web-text highlights that survive re-opening, highlight-to-note with page link, related panel, palette modes (`>`, `#`, `@`), topical search with passage highlights, keyboard shortcuts.
- Settings redesign verified in the browser preview: tabs, client-ID validation (rejects a client secret, accepts a real-looking ID), saving enables sign-in, AI presets fill both endpoints and hide the key for local services, test buttons show friendly failures and time out instead of hanging. The desktop app now removes the PWA service worker so upgrades never show old files.
- Unit tests: 126 pass (adds collections, usage, keys, stemming/similarity, search fusion, embeddings with a fake endpoint, highlight anchoring in jsdom).

## Not verified / not done

- **Google sign-in itself was not exercised**: it needs your own client ID. The checks around it (format validation, guided steps, error messages, Drive API test call) are tested with fakes.

- **v0.2 not run on a real phone or in the packaged apps**: the widget, launcher shortcuts and hold-to-speak compile and are wired, but only the web UI was exercised. Dictation needs a browser with the speech API; it is hidden in the Windows app.
- **Meaning search was tested only with a fake embeddings endpoint**. The built-in topical search is not true semantic understanding: it knows word forms and the topic dictionary, nothing more.
- PDF highlights store text rectangles per page: they stay aligned across window sizes, but highlighting across two pages at once is not supported, and scanned PDFs have no selectable text.

- **Android APK: the v0.3.16 APK has been run on a phone** (see the v0.3.15–0.3.16 section for what was checked). Earlier notes: `gradlew assembleDebug` succeeds (JDK 21, platform 36), so the share-sheet plugin compiles, and the APK manifest contains the share intent filters, camera permission and cleartext traffic. Still untested on a device: share-sheet delivery, QR scanning with `BarcodeDetector` in the WebView, native fetch for clipping, setting up a new LAN pairing, and Drive sign-in. Pasting the pairing link works without the camera.
- LAN pairing is plain http on your Wi-Fi (token-protected, not encrypted). The hosted https PWA cannot call it (browser mixed-content rule); use the phone browser pairing link or the APK.
- The browser clipper is a bookmarklet, not an extension: strict-CSP sites block it, and it only targets the desktop app.

- Windows artifacts were built into `D:\mindvault-build\release` because C: had under 1 GB free (see README, Windows app).
- **Google Drive sync is untested against real Google.** It needs your OAuth client ID. The planner is unit tested and the REST calls follow the Drive v3 docs, but no real sign-in or upload was run. Expect to fix small details on first real use.
- **Drive sign-in inside Electron and Android WebView** relies on the Google Identity Services popup. It should work in Electron (origin `http://localhost:47821`) but is unverified; in the Android WebView popups are unreliable and may need a native sign-in plugin (for example Capacitor social login with an Android client ID).
- Web clipping from a plain browser is limited by CORS (by design: use the desktop/Android app, or set a proxy in Settings). Pages that need JavaScript to render are not captured.
- PDFs without a text layer (scans) are stored but have no extracted text; no OCR.
- Classification is keyword/rule based: broad topic dictionary in English, weak on other languages, and link-only clips classify from the URL text. The optional LLM refinement is implemented and tested with a fake endpoint only.
- Sync is last-writer-wins per item, **except when both sides edited an item since they last synced**: then the newer edit keeps the note and the older one is kept as a new note, "Title (conflict copy YYYY-MM-DD HH:MM)", on both sides, with a toast linking to it (`sync/conflict.ts`). Each device remembers, per sync target (Drive, paired computer, sync folder) and per item, the version both sides last agreed on; items synced before this existed have no record yet, so their first sync after the update is still plain last-writer-wins. Copies are not merged: you compare and delete one by hand. If this device's newer edit would replace the other side's and the other side's version can't be read, the item waits for the next sync instead. Unit tested (peer protocol, folder via the same engine, and Drive against the v3 stand-in); **not run on real devices**. Known edge: re-pairing with a different computer or choosing a different sync folder reuses the old record, which can make a needless copy (never a lost edit); a conflict copy of a PDF points at the same original file. Blobs (PDFs) are uploaded once and never updated.
- No merge screen for conflict copies, no version history, no encryption at rest or in Drive (appDataFolder is private to the app, not end-to-end encrypted).
- No canvas/whiteboard, no plugin system, no folder rename/move UI beyond editing the folder field per item.
- The Windows build is unsigned (SmartScreen warning) and not auto-updating.
- No automated UI/e2e tests; UI was checked manually in the browser preview.

## v0.3 (new look, no inbox)

- **Verified in headless Chrome against the dev server and in the packaged Windows app with the real vault**: one fixed color set (no palette picker), sidebar without the folder tree (Smart views + Recent), compact Home (New, Jump back in, galaxy preview, prompts), Library topic chips, graph with Atlas (fly to a region) and options behind a button, tags and unwritten links hidden in the graph by default. Mobile layout (390 px) and light theme checked by screenshot.
- **Inbox removed**: captures are filed into their suggested folder at once. Items still in the old inbox (from v0.2 or an older synced device) are filed automatically when the app opens; old `#/inbox` links open the New view. Checked in the browser; there is no unit test for this because the store needs IndexedDB.
- An older v0.2 device that syncs with v0.3 still shows its own Inbox for items it captures; v0.3 files them once they arrive.
- Animations (aurora background, turning edge on the search box, button sheen) are CSS only and stop with the system "reduce motion" setting; their cost on low-end phones is not measured.
- APK for v0.3 built; v0.3.16 run on a phone (below).

## v0.3.15–0.3.16 (Obsidian Glass redesign)

- **Verified in headless Chromium against the dev server** (1280 px and 360 px, dark theme): toolbar formatting and undo/redo step by step, tagging a selection, wikilink autocomplete undo, long wikilinks wrapping on phones, code blocks scrolling with the header and copy button fixed, untitled and nested callouts, checked parent tasks not striking sub-tasks, Newsreader italic loading, mention quotes for slug links, phone palette footer.
- Unit tests cover the formatting rules (`core/format`), sanitizer attributes (table alignment, `ol start`, image size, `lang`/`dir`, unsafe URLs still stripped) and callout decoration keeping the text unchanged.
- **Light theme checked** (note, editor, palette, Clusters, Settings, Home, Library at 1280 px and 390 px) with a script that measures text contrast: accent-coloured small text (green link counts and tag stats, callout titles, inline code, the "Voice available" pill) is darkened in light mode to reach 4.5:1. Gradient headings and filled pills were not measured by the script; they were judged by screenshot.
- **v0.3.16 APK checked on an Android phone**: long `[[links]]` wrap without sideways scrolling, and an edit made on the phone syncs to the computer. Tagging failed there: typing `#` on the keyboard over a selected word replaced the word (only the toolbar button was fixed in 0.3.16).
- **v0.3.17**: typing `#` over a selection now makes it a tag too (`beforeinput`). Verified in Chromium with Pixel 7 emulation (keyboard and touch toolbar); not yet on a real Android keyboard, which may send `#` as composition input that can't be intercepted.
- **Not verified**: undo of toolbar edits on Android (phone keyboards have no Ctrl+Z) and in Safari / iOS (the editor falls back to a plain update there if `execCommand` is unavailable, so Ctrl+Z may skip toolbar edits), and Windows high-contrast focus rings.
- Task-list card styling needs `:has()` (Chromium 105+, Safari 15.4+); older WebViews show plain checkboxes.

## v0.3.18 (text from images)

- OCR now rebuilds the page from Tesseract's word positions (`core/ocrLayout`): columns are read one at a time instead of line by line across the page, wrapped lines are joined into paragraphs, larger text becomes headings, and bullet glyphs (often read as `«`, `+`, `*`) become Markdown lists. Tesseract runs in sparse mode, which finds sidebar and label text the default mode dropped.
- Tested on real Tesseract output for two screenshots (an article with a sidebar, and a single-column document with a numbered list), and end to end in the app in Chromium.
- **Not tested**: phone photos of paper (tilted or curved pages, uneven light), tables, and multi-column newspaper layouts with a headline across all columns. Tables come out as lines of text, not Markdown tables. Misread words (for example `wil` for `will`) are an OCR accuracy limit, not a layout one.


## v0.3.19 (graph cloud)

- **Verified** (headless Chromium via `scripts/graph-shots.mjs`, dev server, seeded vaults of 50 and 2000 notes): Cloud and Atlas views at 1400x900 and 390x844 in dark and light themes, with 0 label overlaps, 0 labels under a panel and 0 labels off the canvas in every combination; the Cloud / Atlas switch, Atlas remembered after a reload, `#/graph?focus=<id>` opening Cloud without changing the stored choice, and Esc in Atlas going back to the ring. Unit tests cover layout, labels, Atlas scene and selection hand-off.
- **Settle time, measured**: 50 notes settle in 150-300 ms. 2000 notes (2009 nodes with folders/tags) settle in about 3.7-4.3 s at 390x844 and about 6.8-6.9 s at 1400x900, so the < 3 s goal at phone size is **not met on this machine**. Chromium here renders canvas in software; JS per frame was about 10 ms (layout slice plus drawing) over about 126 frames at 30 fps. Layout stays on the main thread (not moved to a worker). **Verify on a real phone**, where drawing is hardware-accelerated and frames are cheaper.
- **Not verified**: a real phone (touch pinch/pan feel, battery, frame rate at 2000 notes) and the Windows app. Vaults above ~3500 notes were not measured.

## Pictures inside notes

- Paste, drop or pick (toolbar "Add picture") pictures into a note while editing. Each is stored with the vault's other files under its own id and written into the text as `![description](mv-image:<id>)`, so the note stays plain Markdown. Pictures sync with their note (phone pairing, sync folder, Google Drive) and are freed when the last note showing them is deleted.
- **Verified in Chromium against the dev server** (1280 px and 375 px): paste, drop, the picker refusing a PDF, rendering after a reload, a picture not yet on the device showing a dashed placeholder, and a clipboard holding text plus a picture (spreadsheets) pasting the text. Unit tests cover the Markdown format, sync in both directions and repair, freeing on delete, size and type limits, and search by description.
- **Not verified**: Google Drive with real pictures (Drive sync is untested against real Google, see above), pasting from a real phone keyboard or gallery, and HEIC photos (refused with a message: Chromium can't show them).
- Removing a picture from the text keeps its file, so undo can bring it back; such leftovers are not cleaned up yet.
- Pictures are made smaller before they are stored: longest side 1600 px, photos re-encoded as JPEG and possibly-transparent pictures (PNG, WebP) as WebP; GIF and SVG are kept as they are, and so is any picture the result would not shrink. A 4000x3000 photo went from 437 KB to 90 KB in Chromium.
- Several pictures added together (picked, pasted or dropped) go on consecutive lines and read mode shows them as a swipeable carousel with a counter, dots and arrows (arrows hidden on touch-only screens); up to 15 per carousel, a bigger batch is cut to 15 with a message. Removing the blank line between existing pictures joins them into a carousel too. **Verified in Chromium against the dev server**: picking four pictures, the stored sizes, the carousel frame taking the first picture's shape, and the next arrow. **Not verified**: swiping on a real phone, and WebP encoding on Safari/iOS (falls back to the original if the result is not smaller).
- The toolbar's **Carousel** button (next to Add picture; both sit first in the toolbar so they show on a phone without scrolling) adds the picked pictures to the carousel or single picture at the cursor, or starts a new carousel, so pictures can be picked one at a time; Android's picker needs a long-press to pick several, which is why the first version showed no carousel on a phone. A full carousel (15) starts a new one. **Verified in Chromium against the dev server**: three one-at-a-time picks joined into one carousel, and at 375 px both buttons are visible. **Not verified** on a real phone.

## Design pass 3 (Stitch "Mindful Obsidian Glass" screens)

- **Added**: phone top bar (brand, page name, capture streak, settings), streak pill in the desktop sidebar, Home vault pulse with streak (also shown when every note is linked), zoom and "Focus last note" on the Home graph preview, a today's-daily-note card at the end of Home, text-similarity % per connection in the graph inspector (closest first), and dictation in the Daily quick log.
- **Mockup wording** on Home, Daily, Graph, the top bar and the tab bar (Neural Atlas, Synapses, Orphans, Cognitive Pulse, Weave, Recent Ingestions, Daily Chronicle, Spontaneous Capture, Synapse Explorer, Primary Synapses, Traverse Synaptic Path). Library, notes and Settings keep plain wording. "Traverse Synaptic Path" steps to the next connected note (the old Next connection button), and "Open note" moved to the open icon in the inspector header (Enter still opens); tooltips say what each control does.
- **Verified in headless Chromium** against the dev server at 390 px and 1280 px, dark theme: layout, preview zoom, focus link, inspector scores. Unit tests cover the streak and similarity functions.
- **Left out on purpose**: the mock's invented metrics (Cognitive Load, PageRank 0.98, "94% synthesized"), FPS / Z readouts and the user avatar; there is no real data behind them. Similarity is word overlap (TF-IDF cosine), not embeddings, so it reads low for short notes.
- **Not checked**: light theme for the new top bar and cards, and dictation in the quick log on a real phone.

## UI audit fixes (after design pass 3)

- **Mockup wording rolled back** on Home, Daily, Graph, the top bar and the tab bar: plain words again (Items, Connections, Unlinked, Captured today, Intentions, Quick log, Connections, Next connection). The layout and behaviour from pass 3 stay. "100% synthesized" is "100% linked", and the phone tab that opened Home is called Home; the graph lives under Recall, which lights up on the graph.
- **One link average**: Clusters' "Connections per note" now uses the same number as Home (links touching a note, each pair once), instead of outgoing links per item.
- **Previews and titles**: list previews drop task boxes, callout markers and a first heading repeating the title. The note view hides a first heading that repeats the title; it stays in the page so highlight offsets don't move.
- **Accessibility**: axe-core reports no violations on Home, Daily, Library, Prompts, Graph, Clusters, Settings and a note, at 1280 px and 390 px, dark and light (checked in headless Chromium against the dev server). Fixed: names that hid the visible text (streak pill, top-bar brand, week days), heading order, an `h1` on Graph and notes, labelled task checkboxes, unique landmarks, a focus ring on the Daily quick log, 24 px minimum targets (44 px on touch) for See all, tag remove and Clusters folders. The yaw / pitch read-out in 3D Space is gone; the axis marker stays.
- **Each count has one home**: Home shows the vault counts (items, connections, captured today, unlinked). Clusters shows structure only (regions, tags, tags used once), Settings shows storage only (types and size), the Home graph preview drops its "notes · links" badge, and the graph search box no longer repeats the note count (the All chip has it).
- **Graph on phones**: two rows of controls instead of three. The view switch is icons only, beside the region chips; the "3D space · drag to orbit" hint and the notes/links readout are hidden at phone width (desktop keeps the readout). The buttons keep their names for screen readers, but a sighted user now tells 3D Space, Cloud and Atlas apart by icon alone.
- **One-time "Drag to orbit · pinch to zoom" hint** the first time 3D Space opens at phone width (stands in for the hidden mode line). Goes on the first touch or after 5 s and is remembered on the device. Verified in Chromium with touch emulation at 390 px: shown once, gone after 5 s and after a tap, not shown again after a reload, not shown in Cloud or on desktop, shown when switching from Cloud to 3D. **Not checked** on a real phone.
- **Not checked**: screen readers themselves (only axe), text contrast over the glass gradients (axe can't measure it), and the edge fade on sideways-scrolling rows on a real phone.


## Share sheet duplicates (Android)
- One share now saves one document. Apps that share a file usually also send its name, a link to it or (for text files) its whole text; that text is no longer saved as a second note. A real caption alongside a file is still kept as its own note (`src/import/sharePlan.ts`, tested).
- Reopening the app from Recents, or Android restoring it after stopping it in the background, no longer imports the last share again (`ShareReceiverPlugin.remember`, `MainActivity.onCreate`).
- Not verified: the Java changes were not compiled here (no Android SDK; PR CI does not build Android) and not tried on a phone. Edge case: if Android stops the app between receiving a share and the app reading it, that share is dropped rather than imported twice.

## Data safety (persistent storage, Trash, versions, backups) and search speed
- The browser is asked to keep the vault (`navigator.storage.persist`); Settings > Data says whether it agreed. Headless Chrome refused, as a plain Chrome tab often will until the site is installed or used a lot. Firefox shows its own permission prompt at start-up. Not tried in Firefox or Safari.
- Trash: deleted items (here, by Tidy up, or synced from another device) stay 30 days per device with their files; Undo on the delete toast. Version history: last 20 versions per note, one per 10 minutes of editing plus one whenever sync or a restore replaces the text. Neither is synced. Database is now version 2; the upgrade from version 1 was checked in Chromium with existing notes.
- Trash and versions are not in backup files (a backup holds live items only).
- Weekly backups: the desktop app writes `Documents/Mindvault backups/mindvault-backup-YYYY-MM-DD.json` and keeps the newest 8. Not run here (no Electron display); the IPC handler was only syntax-checked. Browser and Android get a Home reminder instead, since they can't save a file without a tap.
- Search and related notes: measured on 5,300 generated notes (33 MB): search ~80 ms -> ~7 ms per keystroke, similarity index rebuild after an edit ~2.6 s -> ~70 ms (server CPU; phones are slower). The first build after start-up is still ~2.6 s at that size.
