# Interface

The « Atelier » design system, the interface (panels, primitives, styling, behaviour) and the internationalisation of the texts.

## "Atelier" design system (CSS variables, `src/ui/theme.css`; the charter is described in `docs/charter.md`)

Cool blue-grey neutrals with no warm cast, graphite bars, white raised cards and one crisp blue accent (`#2557d6` on the
panels, `#7AA5FF` on the graphite and in the dark theme), with its full scale (hover, tint, on-dark); glacier and moss are used
sparingly for meaning only. Radii 8 and 14 px, soft shadows, Manrope headings. The open tab of the rail is a pill of the
accent; the blocks of the timeline are frosted glass (translucent fill, fine white hairline, radius 6 px, alternating lane
bands). The names of the tokens (`paper`, `card`, `ink`, `glacier`, `moss`) come from the first charter and are kept.
The dark theme remaps the roles (panel `#0F1217`, card `#181C23`, control `#0A0C10`, bars `#0A0C10`).
Contrast measured on the computed colours: text ≥ 4.5:1 on every pair, controls ≥ 3:1.

| Role | Variable | Value | Contrast |
|---|---|---|---|
| Panel background | `--color-paper` | `#F5F6F8` | ink 16.6:1 |
| Cards, segmented wells | `--color-card` | `#EAEDF1` | ink 15.3:1 |
| Text, shell | `--color-ink` | `#14171C` | |
| Menus, toasts, tooltips on the shell | `--color-ink-raised` | `#232932` | white 14.6:1 |
| Secondary text | `--color-ink-soft` | `#465061` | paper 7.5:1, card 6.9:1 |
| Separators | `--color-line` | `#DDE2E9` | decorative |
| Field and control borders | `--color-line-strong` | `#8590A1` | white 3.2:1, paper 3.0:1 |
| Primary action, selection | `--color-accent` / `--color-accent-strong` (hover) | `#2557D6` / `#1A43B0` | white on it 6.2:1 / 8.5:1 |
| Selected tile, chip, current project | `--color-accent-tint` | `#DCE7FD` | ink 14.4:1 |
| Accent on the shell (focus, playhead, open tab) | `--color-accent-light` | `#7AA5FF` | ink 7.4:1 |
| Secondary text on the shell | `--color-glacier` | `#AEBFDD` | ink 9.7:1 |
| Information badge on paper | `--color-glacier-deep` | `#28489A` | paper 7.8:1 |
| Start, success | `--color-moss` / `--color-moss-light` | `#1D7A52` / `#72D6A4` | paper 4.9:1 / ink 10.2:1 |
| Attention (unsaved, tiles in error) | `--color-amber` / `--color-amber-light` | `#86580A` / `#F4C75A` | paper 5.7:1 / ink 11.3:1 |

Colours chosen in « Réglages » keep working; the defaults of before « Atelier » (accent `#B8361A`, bar `#1C2A33`), stored by
whoever never chose, are read as the new defaults (`parseAppearance`).

Semantic roles over the palette (component CSS uses these): `--surface-chrome`, `--surface-chrome-raised`,
`--surface-panel`, `--surface-card`, `--surface-control`, `--text-1`, `--text-2`, `--text-on-dark`,
`--text-on-dark-2`, `--line`, `--line-strong`, `--accent`, `--accent-hover`, `--accent-tint`, `--accent-on-dark`,
`--status-attention`, `--status-ok`, `--status-error` (each with an `-on-dark` variant), `--shadow-card`,
`--shadow-pop`. Selected states (tiles, chips, switches, sliders, checkboxes) are in the accent; segmented controls
are a card well with a white pill; the only filled accent buttons are the primary action of a view.

Headings: Manrope (`--font-heading`; a section title in bold sentence case, `panel-title`; a part of a section in semi-bold, smaller and muted, `panel-subtitle`; a row name in IBM Plex Sans, `type-label`); body and buttons: IBM
Plex Sans; the map and the overlay may take Barlow Semi Condensed 600/700 (`barlow` in `OVERLAY_FONT_IDS`); Fraunces stays
among the fonts of the overlay and the posters. Fonts **bundled** (no network access): WOFF2 in `public/fonts/` (Fraunces
variable opsz + wght, IBM Plex Sans variable wght, IBM Plex Sans Condensed 500/600/700 for the film, Barlow Semi Condensed 600/700, Manrope 600/700), `latin` and `latin-ext` subsets declared through `unicode-range` in
`src/ui/fonts.css` (imported by `src/main.tsx`); the browser downloads a subset only if a character requires it.
Sources, versions and licenses: `public/fonts/README.md`. `src/ui/fonts.test.ts` checks that every referenced file exists and
that every drawn font (UI, overlay, 3D labels) has its face. Text contrast ≥ 4.5:1.
Track colors (`TRACK_COLORS`) are chosen for legibility over orthophotos, not from the design system; the other sets are in `src/core/harmonies.ts` (« Harmonie de couleurs », `film.md`).

## Interface

Dark shell (ink) around light panels (paper), in the "Atelier" tokens. Styling: Tailwind utilities in the components, the shared `@utility` classes of
`src/ui/utilities.css` and a little hand-written CSS, see « Styling » below. Tokens in `theme.css`: the semantic roles listed above (aliases of the palette; the dark theme
only remaps them), sizes (`--topbar-h` 48, `--rail-w` 64, `--panel-w` 320, `--dock-w` 300,
`--statusbar-h` 24, `--control-h` 32, `--space-6`), `--shadow-card`, `--shadow-pop`, `--focus-ring-on-dark` (accent on
ink, 7.3:1). Dark theme: `:root[data-theme='dark']` in `theme.css` remaps the panel roles (`--surface-panel/card/control`,
`--text-1/2`, `--text-info`, `--line`, `--line-strong`, status and shadows); the bar, rail and status bar are dark in both
themes. Roles added for it: `--accent-fill` / `--accent-fill-hover` (fill under white text), `--text-info`, `--swatch-border`;
`--status-error*` are fixed reds (they no longer follow the accent).
**Primitives** (`src/ui/primitives/`, one file per component, exported from `index.ts`, with a `<name>.css` skin only where the component
needs one; screens never import `@heroui/react`): `Button` (`variant` primary / secondary / icon, `size="sm"`, `block`; it keeps the `.btn` / `.icon-btn`
classes the CSS of the screens keys on), `Tip` (tooltip, see "Tooltips"), `Menu` (list of actions: opened by a trigger, or at a
`point` for the right-click menu of the 3D view; `sheet` makes it a bottom sheet on a phone) and `Popover` (panel with its own
controls, same two modes). Both are portalled out of their container (into the open `Modal`, if any) and carry
`data-local-escape`, so an open one closes before the app's own Escape; their skin is utilities (`overlay-frame`, `overlay-sheet`, `overlay-item` in
`utilities.css`), HeroUI's CSS for them is not imported. `Tabs` / `TabList` / `Tab` / `TabPanel` (the rail: panels kept mounted, the shown one the only `tabpanel`, the others inert and hidden by the skin; the arrows follow `orientation`; a press on the shown tab calls `onReselect`; the DOM ids of tabs and panels are the library's, the screens and tests key on `data-testid`), `Toast` (the messages, see "Messages") and `Disclosure` (the button and folded body of a `SettingRow`). Tabs and Disclosure import no HeroUI CSS: their look is the screen's. The choice controls: `Switch` (a whole feature on
or off), `Checkbox`, `Chip` (one of several choices, a pill ticked when chosen), `RadioGroup` with `Radio` (`look` `segmented`,
`chips`, or `plain` for options the screen draws: the 3 × 3 `AnchorPicker`, the output-format buttons, the proportion tiles; the arrows move and choose, the screens' CSS keys on
`.option__label`; a `Radio` forwards its `ref` for a `Tip`) and `ToggleButtonGroup` (the segmented look for buttons that switch what the screen shows). Their `checked` /
`value` / `onChange` take the values, not events; a `title` is a native tooltip over the whole control; a `<fieldset disabled>`
around them dims them. `Select` (`options` of `{ value, label, disabled? }` or groups of them, `value` / `onChange` on the value, `look` `field` or `bar`) is the browser's own `<select>` on a touch screen (`pointer: coarse`, for its native picker) and a button that opens a list (typed letters, arrows, own Escape, portalled like the menus) elsewhere; one list of options feeds both, and a `<label htmlFor={id}>` names either. The fields: `Slider` (a track and thumb with the value written out in an `<output>`; the range input inside keeps
the arrows, Page Up / Down, Home and End and the screen-reader name, taken from `aria-labelledby` / `aria-label`; a drag on the thumb is
one undo step through `[data-slider]` in `installSliderGestures`, a vertical swipe from the rail scrolls the panel, and `onChange` is
never called twice with one value; a double click on the track or the thumb puts `resetTo` back; `origin` draws the middle of the track for a signed setting: the fill goes from it to the thumb and a tick marks it, and `slider--warmth` tints the rail from cool to warm; the other colour and light sliders have a rail like it in `slider.css`: `slider--tint` green to magenta, `slider--greenery` yellow to green, `slider--saturation` grey to vivid, `slider--light` dark to light, `slider--shadows`, `slider--highlights` and `slider--contrast`), `NumberField` (React Aria's, so the entry is settled on Enter or leaving the field, within `min` / `max`
and on the `step`; `live` also applies each number typed in range; Escape puts the stored value back) and `TextField` (`label` above, or
`aria-label`; `type` `password` / `search`, `inputMode`, `labelClassName` for a label on a dark panel); `NumberField` and `TextField` take the project's `.input` look and no HeroUI CSS. `DateField` (a day as `'YYYY-MM-DD'`, `''` for none) and `TimeField` (a time as `'HH:mm'`) are the browser's own `<input type="date">` / `<input type="time">` on a touch screen (`pointer: coarse`, `useCoarsePointer`: the wheel and calendar of the system are made for a finger, as for `Select`) and, elsewhere, React Aria's segments in HeroUI's date input (typed or changed with the arrows, in the language of the application) with, for the day, a calendar over the page (`DatePicker`, portalled into the open `Modal` like the other overlays, `date-panel` skin in `primitives/date-field.css`); `onChange` is called only with a complete value or `''` once every segment is cleared, and the segments (`DateFieldPicker.tsx`, `TimeFieldSegments.tsx`) are loaded when first shown (`lazy`, the browser's input stands in meanwhile), so the date code stays out of the first screen. `Modal` (the dialogs: shortcuts, sources, Strava, diagnostic report; `open` / `onClose` / `title`, the heading is the dialog's name; modal, focus kept inside and given back, Escape and a click on the backdrop close it, it scrolls, full screen on a phone) marks its dialog `data-modal`: `openDialog()` / `isModalOpen()` (`overlay.ts`) find it, so menus, popovers and tooltips opened from inside are portalled into it and the app's own shortcuts wait. `ColorField` (the colour: a button showing it that opens a panel, area / hue slider / hex field, for any colour, bottom sheet on a phone, plus optional `presets` to pick in one tap; the value is a lowercase `#rrggbb`, `onChange` is called while dragging like the native input it replaces; `dot` is the button alone, `children` follow it). Modal and ColorField, like the overlays, import no HeroUI CSS. HeroUI's styles are imported in `theme.css`
piece by piece (base, theme, utilities, then `components/<name>.css` of each primitive in use, then `primitives/<name>.css`, the
app's skin of it), and its theme variables are set there from the roles above (`--background` = `--surface-panel`, `--surface` =
`--surface-card`, `--overlay` = the raised ink of the bar and tooltips, `--default` = `--surface-card`, `--border` = `--line`,
`--field-*` = the control surface and `--line-strong`, `--radius` = `--radius-md`; `--accent` and `--accent-hover` are the
app's own, so a filled accent surface uses `--accent-fill`); `--color-accent` and the radii stay the app's (second `@theme`
block). A Tailwind `@theme` token of HeroUI that the app also defines must keep the app's value.
**Styling** (read this paragraph before touching a screen). Tailwind CSS 4 runs at build time only
(`@tailwindcss/vite`, nothing at run time). `theme.css` imports it and declares the palette, fonts, type and spacing scales, radii and
shadows as `@theme` tokens (`bg-ink`, `text-accent`, `font-heading`, `text-body`, `h-control`…), the semantic roles above, the `dark`
variant (the theme attribute, never the system scheme) and the named variants `touch`, `drawer`, `phone`, `phone-any`,
`phone-landscape` and `bar-condensed` (the breakpoints of the shell, named once). **Scale**: one, proportional to the screen, no size per device. The root size is `clamp(13px, 10.85px + 0.735vmin, 16px)` (the shorter side: a phone is about 13.7 px either way up, a tablet or a computer 16 px), and every length is in rem: Tailwind's `--spacing`, the shell (`--topbar-h`, `--rail-w`, `--panel-w`, `--statusbar-h`, `--phone-transport-h`), the controls (`--control-h`, a finger `max(36px, 2.75rem)`) and the text tokens, each with a floor (`--text-body: max(13px, 0.875rem)`…). Only the 16 px of the fields (no zoom on focus in iOS), the canvas and hairlines stay in px. A new size is written in rem or as a token, never as a px value for one kind of screen. `utilities.css` holds the `@utility` classes
several components share (`type-label`, `type-hint`, `panel-head`, `rail-tab`, `btn-chrome`, `overlay-frame`…), the frames of the
shell (`shell-frame`, `panel-frame`, `dock-frame`, `tabpanel-frame`, `stage-frame`, `dock-section`: a frame that sets defaults for its
children does it with `:where(&) > *`, so the children's own utilities win), the keyframes `tip-in` and `sheet-in`, and the
`timeline-sized` variants. A component carries its layout, spacing and type as utilities in its `className` (a string too long for the
JSX is a `const` above it with a comment) and reads the state attributes of the components (`aria-selected`, `data-selected`,
`data-focus-visible`…), never extra state classes; tests and the end-to-end scenarios find controls by role, label or `data-testid`,
never by a styling class. What stays hand-written (about 2,100 lines with `utilities.css`, in `@layer base` / `@layer components` so that a utility wins):
`src/index.css` (reset and page base), `theme.css` (focus ring, form controls, the dark theme, and at its end what the breakpoints
change in the `:root` variables and in the form controls of a touch screen), `appearance.css` (the page background), `fonts.css` and the skins
`primitives/<name>.css`. `shell.css`, `app.css` and `exportPanel.css` are gone: the shell layout, the panels, the dock, the stage, the
drop veil and the point-of-interest form are utilities in the components that use them. Hooks the code looks for are data attributes
(`data-stage` on the 3D view for the thumbnail, `data-sheet-handle`, `data-collapsed` on the shell body, `data-rail`).
**Appearance** (« Réglages » › « Apparence », `PreferencesPanel`): theme Clair / Sombre / Système, accent colour, bar and rail
colour, reset. Device preferences in `Preferences.appearance` (`openflyover.preferences.v1`, `parseAppearance` in
`appearance.ts`). `applyAppearance(root, appearance, systemDark)` sets `data-theme` on `<html>` and the
properties `--color-accent*`, `--surface-chrome*` (nothing for the default colours). `installAppearance()` (`preferences.ts`,
called first in `main.tsx`) applies it at start-up and on changes of the preferences or of `prefers-color-scheme`; `index.html`
has a tiny inline script for the theme before the first paint. Free colours are clamped: the accent so that white text
keeps 4.5:1, the bar for its secondary text (hint in the panel). Compact: spacing scale ×0.85, `--control-h` 28 px with a fine
pointer (`appearance.css`).

- **Top bar** (`TopBar.tsx`): the logo with a chevron, one button that opens the **OpenFlyover menu** (see below), project name editable in place (`projectName` in the store, empty = name of the
  first track, `effectiveProjectName`) and the saved state, told by the save icon (a dot while modified, the accent colour for 3 s once saved: `data-save-state` `unsaved` /
  `saved` on the button; `savedProject`: settings, tracks and name at the
  last save or the last open, compared by reference, `isProjectDirty`; a project with a track is saved
  automatically in « Mes projets », see "Project"), undo / redo, "Ouvrir" (open, icon only; a single picker: `.opnflvr` / `.json` → project, anything else → track import,
  `routeOpenedFiles`; opening a project clears the history), "Enregistrer" (save); in the center the **output format** ("Libre" (free),
  16:9, 9:16, 1:1, 4:5, 21:9); on the right the language and "Exporter" (export), the only primary button of the shell, which opens
  the export drawer and becomes "42 % · Annuler" during an export (a first click asks « Annuler l'export ? », a second one within 4 s cancels). Meanwhile the side panel, the inspector and the timeline are `inert` (the export reads the settings and the film live) and look switched off (`shell-frame` in `ui/utilities.css`: dimmed and grey). In the desktop app it is the title bar of the window
  (see "Desktop application", « Title bar »): `data-tauri-drag-region` on the bar and on each of its empty containers (the attribute works only on the
  element that carries it), and `WindowButtons` after "Exporter" when `Platform.windowControls` exists (`btn-chrome-close`, `utilities.css`: red under the pointer).
- **OpenFlyover menu** (`AppMenu.tsx`: `useAppMenu` builds the entries and their dialogs, `LogoMenu` is the button, `Menu` primitive): what is about the
  application itself and not used all the time. « Mes projets » (back to the home screen: `closeProject` with the question of `openChoice.ts`,
  the waiting change written first, disabled without a track or while a film renders), « Nouveautés » (`WhatsNewDialog`: what changed, in the words of
  the users and by version, newest first; `ui/whatsNew.ts`: `WHATS_NEW`, an icon, a title and a sentence per item, the texts in the `news` domain of
  the five languages; a minor version stands for its patches), « Guide d'utilisation » (in a new tab, `guideUrl`: the French guide for the French interface, the English one for the other languages),
  « Revoir la visite guidée » (`startTour`, also in the help, disabled while a film renders), « Raccourcis clavier » (`HelpDialog`, also opened by `?`; not on a phone, `usePhoneAny`) and « À propos et mises à jour » (`AboutDialog.tsx`: version, « Rechercher une mise à jour » on
  the desktop, then the sources and licences). A dot on the logo button shows until the newest version was opened (`Preferences.whatsNewSeen`,
  compared with `LATEST_NEWS`): adding a version means its items first in `WHATS_NEW` and its keys in the five `news.ts` files. On a portrait phone the logo is hidden
  (`usePortraitPhone`) and the same entries head « Plus d'actions », above a line (`separator` of `MenuItem`). The button is not a drag region of the
  desktop title bar: a click on it must open the menu.
- **Output format**: a format writes `settings.video.aspect` (saved, undoable); "Libre" is a preview
  flag (`freeFraming` in the store, neither saved nor undoable). Outside "Libre", `Stage.tsx` frames the 3D view to the format
  (`frameRect`, ink bars): the stage (`stage-frame`, `data-stage`), which holds the 3D canvas, the overlay and the legend, takes the framed
  rectangle; the overlay therefore follows the exported area with no change to `src/overlay`. The export renders into this visible canvas.
  Without a track, no framing: the home screen (`EmptyState.tsx`), a paper page over the whole view (no sky gradient),
  one centred column: what the app does (one sentence and three points: free, no account, everything stays on the device),
  "Choisir un fichier" (choose a file), "Importer depuis Strava", "Essayer avec l'exemple" (try the
  sample), "Ouvrir un projet…" (open a project; a single picker whose `accept` changes), a « Nouveau en <version> » card
  (the first titles of `WHATS_NEW[0]`, opens « Nouveautés » and marks them seen like the menu entry), then "Récents": the three latest
  entries of « Mes projets » but the open one (`useLibraryStore`, kept fresh by the always-mounted Projet tab), and links:
  the desktop installers of the latest release (website only) and GitHub. The user guide (published with the site by
  `pages.yml` under `docs/`) is an entry of the OpenFlyover menu.
- **Rail and panel**: vertical rail of icon + label tabs, five groups on every device (`TAB_GROUPS`: Trace, Scène (Carte, Météo, Lumière), Caméra (Survol, Objectif), Habillage, Projet (Projet, Réglages); a group opens the tab of it last shown, a `ToggleButtonGroup` at the top of the panel, `data-sheet-fixed`, switches between its tabs; Ctrl+K and the saved tab name a tab, its group follows) (64 px; `Tabs` primitive: `tablist`, one tab stop, arrows (up / down in the rail, left / right in the phone's bar) and Home / End, a press on the open tab folds the panel) and a
  320 px panel, one tab at a time, nine tabs in montage order (`SHELL_TABS`), one question each: **Trace** (track; track list with "Ajouter" (add; a menu: « Fichiers GPX, FIT, IGC ou KML… », « Activités Strava… », « Tracer sur la carte… »), waiting message without a track, then the « Trace » line settings and « Marqueur », hidden without a track),
  **Carte** (map; base map and water, relief, OSM landmarks and points of interest, 3D labels),
  **Météo** (weather; weather of the outing, clouds, weather in the image), **Lumière** (light; atmosphere, shadows,
  exposure, sun, colour grading), **Survol** (flyover; camera, pacing), **Objectif** (lens effects),
  **Habillage** (overlay), **Projet** (project; the open project's actions, « Mes projets », presets, offline packs), **Réglages** (preferences of the app on this
  device, not of the project: `src/ui/preferences.ts`, `openflyover.preferences.v1` in `getPlatform().storage`, parsing
  `parsePreferences` in `shell.ts`; not shown on the home screen). All tabs stay mounted (`hidden`): weather, landmarks and export have
  side effects. `App` builds their contents, the stage and the timeline once per track state (`useMemo`, the timeline
  also per `sheetOpen` and the phone layout): a tab switch re-renders the shell (tab bar, top bar, status bar), not the nine panels nor the
  3D scene (see "Phone and tablet"). Flat sections separated by a rule, sticky section header (title + the ↺ "modifié" reset button, `ModifiedMarker`). A click
  on the open tab, the button at the bottom of the rail or `[` collapses the panel. Tab and collapsed state are remembered by the browser
  (`getPlatform().storage` `openflyover.shell.v1`, `parseShellPrefs`: an unknown tab id falls back to Trace), not by the project.
  **Home screen** (no track): the rail holds « Projet » alone, folded, and « Exporter » is hidden (`ShellState.home`,
  `shownTabs`, `tracks` event sent by `App` when the first track arrives or the last one goes): the other tabs, the
  export drawer (Ctrl+E) and the keyboard moves cannot reach a hidden tab. The first track brings the tabs back as last
  left (« Trace » in place of « Projet »); the home screen's state is never remembered.
  The tab list scrolls when it does not fit (short window; phone bar), and `App` scrolls the open tab into view.
- **Right dock** (300 px): non-modal export drawer (`ExportPanel`: formats as tiles, resolution, estimate, "Exporter
  la vidéo" (export the video), sections « Image », « Encodage », « Rendu »; summary duration · frames · codec ·
  size on one line; modes "Vidéo" (video), "Boucle" (loop), "Plusieurs formats" (several formats): resolution chips per format, still image, poster,
  batch estimate, "Tout exporter" (export all), progress "2 / 4 · 16:9 1080p · 42 %", file list, and "Affiche" (poster));
  otherwise the **inspector** of the block
  selected on the timeline (`FilmInspector`, two `<aside class="dock">` of which only one is visible: selecting a block brings its inspector over the drawer (the
  `inspect` event closes it, `exporting` keeps it while an export runs), opening the drawer puts it over the inspector,
  which comes back when the drawer closes if the block is still selected). Below 1360 px wide, only one side is open at a
  time: whatever fills the dock (drawer or inspector) collapses the panel, which comes back when the dock empties; expanding the
  panel empties the dock and deselects the block (`shellReducer`: `inspecting`, `inspect` event, which `App` sends when
  `filmSelection` changes, after a press is released: the timeline does not change scale during a drag).
- **Timeline size** (`TimelineResizer.tsx`, pure and tested `layoutSize.ts`: `TIMELINE_HEIGHT_KEY`,
  `parseTimelineHeight`, `timelineHeightRange`, `clampTimelineHeight`): on wide layouts (not the phone layouts), a thin
  separator (`role="separator"`, « Taille de la timeline ») between the 3D view and the timeline. Pointer drag (capture),
  Up / Down (Shift: larger), Home / End (smallest / largest), double-click = default layout. The height is clamped
  (transport row + ruler + « Plans » lane at least; the view keeps at least 35 % of the shared height) and re-clamped on
  window resize. Remembered per device (`getPlatform().storage`, `openflyover.layout.v1`, `{"timelineH": px}`), not in the
  project nor in `preferences.ts`; absent = the timeline takes the height of its content. The handle sets
  `data-timeline-sized` and `--timeline-h` on the view (`<main>`), which the timeline reads through the `timeline-sized` variants (`utilities.css`); the stage resizes through its `ResizeObserver` and R3F invalidates on
  size changes; the export renders its own size. Disabled during an export.
- **During an export**: tabs, panel collapse, format, "Ouvrir", "Recadrer" (reframe), undo / redo (buttons) and
  closing the drawer are disabled (resizing the scene would resize the canvas).
- **View**: floating "Recadrer la vue" (reframe the view) button (F); click on the track and right-click menu (`TrackPicker`, see "Film and
  timeline").
- **Touch gestures**: 3D view, the controls' own touch handling (`OrbitControls`: one finger orbits, two pinch to
  zoom and pan; the controls set `touch-action: none`); a double tap (two one-finger taps within 300 ms and 30 px,
  `useDoubleTapFit` in `CameraRig`, touch only) fits like F; a tap on the track moves the playhead, a long press
  (500 ms, one finger still within 10 px, `TrackPicker`) opens the right-click menu, a second finger cancels both.
  Timeline: blocks, grips and playhead drag with the same pointer events as the mouse (pointer capture, content in
  `touch-action: none`); a second finger is not a press (`isPrimary`) but a pinch, which zooms around the fingers'
  middle and scrolls as they slide (touch listeners on the scroller, `zoomAt`).
- **Safe zones** (`src/ui/SafeZones.tsx`, pure and tested geometry in `src/ui/safeZoneLayout.ts`): floating button below
  "Recadrer" (outside "Libre") or G; preview state (small `useSafeZonesStore` store, neither saved nor undoable, off at
  startup). DOM layer in the framed stage (`data-stage`), above the overlay, `pointer-events: none`: the export (canvas)
  never sees it. 16:9, 1:1, 21:9: action safe 93% and title safe 90% (EBU R 95), dotted. 9:16 and 4:5:
  areas hidden by the interface of vertical feeds (union of Instagram Reels / TikTok / YouTube Shorts measured on a
  1080 × 1920 screen, rounded to the safest value: top bar 220 px, buttons on the right 160 × 720 px, caption at the bottom 440 px),
  hatched; a 4:5 is placed full width in the middle of this screen and only the parts that cover it remain
  (`phoneInterfaceOver`).
- **Messages** (`toast.ts`, `Toaster.tsx`, `primitives/Toast.tsx`): small zustand store (`showToast`, `dismissToast`, pure
  `pushToast`: the same message replaces the old one, 4 at most, the oldest error leaves last), the list of which the
  `Toast` primitive (HeroUI Toast, its queue kept in step with the list) shows at the bottom center of the view,
  above the timeline (on a phone over the bottom sheets too, which would hide it), in a single always-mounted `aria-live` region. Success and info disappear after
  `toastDuration` (5 s, up to 12 s for a long text), timers paused while the pointer or the focus is on the messages;
  errors as `role="alert"`, until closed; optional action button. Sources: import (`importFiles` from `importFlow.ts`, bound
  to the store by `projectActions.ts`: "Trace « … » importée", failures), project opened / saved / file
  warnings, presets (saved, "Préréglage appliqué : …"), export ("Vidéo prête · Télécharger à nouveau", "Image
  prête", failure, "Export annulé"), "Réglages remis par
  défaut · Annuler" (`resetSettings` returns a guarded undo: it only acts if the settings are still those it
  returned, so never on a later or earlier step; the message disappears on the next settings change).
  Also photos added to the timeline and placed where they were taken ("Annuler" puts them back at the playhead).
- **Errors** (`ErrorBoundary.tsx`, `errorToasts.ts`): one boundary around the whole app (`main.tsx`: the last-resort card,
  « Enregistrer le projet » / « Recharger »), and the same component with `zone` around the 3D view and its overlay
  (`Stage`), each tab of the side panel, the inspector and the export drawer: a crash there shows "Cette partie n’a pas pu
  s’afficher." with « Réessayer » (mounts the zone again) in its place, the rest of the shell stays usable. A lazy chunk
  that could not be fetched (`isChunkLoadError`: an app left open across a release asks for files the server no longer has)
  shows « Recharger » instead, as React keeps the failed import. `installErrorToasts` (`main.tsx`) listens to
  `unhandledrejection` and `error` on `window`: one generic error toast at most every 5 s, nothing for an `AbortError` or
  an `error` event without an error object (cross-origin « Script error. », « ResizeObserver loop »); a chunk failure, or
  Vite's `vite:preloadError`, gives the toast « … rechargez la page » › « Recharger ». Nothing reloads by itself (unsaved
  work), and nothing is kept from the console (no `preventDefault`).
- **Drop anywhere**: `dragover` / `drop` on `window` (`ui/useFileDrop.ts`, called by `App`): `.gpx`, `.fit`, `.igc`, `.kml` and `.kmz` files imported, `.opnflvr` (or an older `.json`) opened
  as a project (`openFiles`, routing `routeOpenedFiles`), full-screen veil "Déposez vos traces GPX, FIT, IGC ou KML" (drop your tracks)
  (`pointer-events: none`) during the drag (`isFileDrag`). A drop already handled (`defaultPrevented`: the timeline
  takes photos) is left as is, and the veil fades out over the timeline; nothing is accepted during an export.
- **Timeline bar**: timecode `formatTimecode` (minutes on two digits) and fixed-width readout values: the bar never
  wraps differently while the film plays, so the view never resizes. The recorded clock time only with the « Réglages »
  preference. Tool buttons are icons only (tooltip and `aria-label`), « Options du film » included. During an export the
  timeline keeps the playback it had (it does not follow the export's playhead, so it does not re-render per frame).
  While a film plays the timeline does not render at each frame either: it selects only `playing` and `speed`; what
  follows the playhead (readouts, playhead, flown part of the profile, ruler slider, ◀ ◇ ▶ of `KeyGroup`) selects the
  playback itself, and the scrolling that follows the playhead runs from a store subscription.
- **Status bar** (24 px, below the timeline), calm: it says what loads and what failed, nothing else. Map state of the
  current view (`ui/mapStatus.ts`, pure): a ring and "Chargement de la carte… 72 %" (drawn tiles over drawn + awaited
  ones, `pendingVisibleTiles`; never back during one load, at most 99 % until complete; a load under 0.5 s does not
  show); nothing once the map is complete; "N images de carte en erreur" (N map tiles in error) in yellow with a tip, loaded or not;
  nothing before the first tile; not a live region, the ring is a `progressbar`. Import in progress. The other fetches
  (Météo / Repères / Région / Eau / Forêts / Glaciers from `useWeatherStore`, `useLandmarkStore`, `useRegionStore`,
  `useWaterStatusStore` in `scene/waterStatus.ts`, `useForestStatusStore` in `scene/forestStatus.ts`,
  `useGlacierStatusStore` in `scene/glacierStatus.ts`) are summed up by `layerNotices` (`mapStatus.ts`, from `fetchChip`):
  one indicator "Chargement : Météo, Eau" for those loading (`queued` « en attente » counts as loading: the request
  waits for the Overpass queue, `onStart` of `cachedOverpassQuery`), one "Échec du chargement : Forêts" for those
  in error (the text of the bar, only its icon in yellow; tip: their store messages), followed by « Réessayer » (`retryNow`: a new
  try of every failed layer now; disabled while a film renders; « 1 échec · Réessayer » on a phone upright); loaded and « nothing here » (`unavailable`, `none`) say nothing.
  **Failed fetches** do not stay failed: while a layer is in error and none is loading, `FetchChips` counts a new try
  (`useRetryStore.tries`, `state/retry.ts`) after `retryDelayMs` (10 s, 30 s, 60 s, then every 5 min; back to 10 s once
  nothing is failed), at once on the `online` event, never while a film renders. What loads a layer listens to the count
  and asks again only for what failed: `useTrackResults` (water, forests), `GlacierLayer`, `syncWeather` and
  `syncLandmarks` with `retry`, `retryRegion`. Test: `ui/StatusBar.test.tsx`. `STATUS_CHIPS`
  in `shell.ts` lists them; all are shown (`DEFAULT_PREFERENCES.status`: the choice left « Réglages », a stored
  `status` or `performance` preference is still parsed and no longer read). The performance readout is not on the bar: it is read every second only while « Sources et licences » is
  open (`usePerformance`, `perfParts`: frames per second counted with R3F `addAfterEffect`, textures and geometries of
  the renderer through R3F `_roots`, loaded tiles, JS heap where `performance.memory` exists, desktop RAM and CPU through
  the Tauri command `system_stats`), the parts of `DEFAULT_PREFERENCES.performance`; the bar itself keeps the short credits of the active sources, always
  visible (`compactCredits`, `SOURCE_CREDITS`; OpenStreetMap first and linked to its copyright page; OpenTopoMap and
  Esri never collapsed, Esri's providers behind « … » below 560 px: OSMF, OpenTopoMap and Esri ask for a credit visible
  without interaction), (the full lines are in « À propos et mises à jour » of the OpenFlyover menu: `AboutDialog.tsx`, `overlayCredits`, same
  strings as in the film, licence links, and for IGN layers the update date of the data read
  from the tiles' `Last-Modified` (`terrain/sourceDates.ts`, Licence Ouverte Etalab 2.0) or « date de mise à jour non
  communiquée par le service »; `useCreditSources` gives the sources on the map to both).
- **Shortcuts** (`src/ui/shortcuts.ts`): `SHORTCUTS` registry (id, keys, label, group Lecture / Montage / Projet /
  Vue (playback / editing / project / view)) shown by the "Raccourcis clavier" (keyboard shortcuts) box (`HelpDialog.tsx`, `Modal`, "?" or the OpenFlyover menu)
  and reused in tooltips (`withShortcut`). `matchShortcut(key, keyFocus(target))`, pure: Ctrl/Cmd+S save,
  Ctrl/Cmd+O open, Ctrl/Cmd+E export drawer, F reframe, G safe zones, S stop at the marker, T text at the playhead, `[` collapse
  and `?` help (AltGr / Shift accepted), Esc, ← / →
  (Shift: 5 s, `seekTime`), Home / End, Alt+← / Alt+→ previous / next keyframe (`seekKeyframe`, default prevented: it is
  also the browser's « back »); nothing in a text field or a list (`isTextEntry`), and no arrows or Home / End
  on a control that uses them (slider, radio, tab, timeline ruler). No digit shortcut (AZERTY). No Ctrl+N (browsers keep it for a new window). `App`
  (`ui/useShellShortcuts.ts`) listens in the capture phase (no shortcut while a modal box is open); Esc closes, in order, the (native)
  box, the export drawer, then the timeline selection (also from an inspector field); an open menu
  (timeline "Options", right-click on the track: `data-local-escape`) closes itself first. Moving
  the playhead and S / T live in `SeekShortcuts` (`ui/SeekShortcuts.tsx`: component with no render output, film clock, bubble phase: a selected
  block keeps its arrows).
  `installHistoryShortcuts` (Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, Ctrl+Y) and Space (timeline) stay where they are.
- **Tooltips**: the `Tip` primitive (`src/ui/primitives/Tip.tsx`, HeroUI Tooltip), after 450 ms, on hover and keyboard focus,
  on every icon-only button; it wraps no element (its listeners sit on the child, the text is portalled, into the `Modal` that holds
  the child). `side` (`top`, `left`, `right`) and `align` (`start`, `end`) near the edges of the window; any other tip is
  shifted inside the window or flipped by React Aria's positioning. A long press shows it on a touch screen (`tap`: a tap too, for
  an ⓘ), any key (Escape included, which the app still gets) or a press closes it, no tooltip on the phone's tab bar. Timeline blocks
  keep their `title` (full label).
- **Widths** (the variants of `theme.css` in the `@utility` frames of `utilities.css`, and the media block at the end of `theme.css`; the desktop layout from 1100 px up is unchanged by the touch
  rules, which only match a coarse pointer): at 1280 px the panel and dock shrink to 280 px and "Ouvrir / Enregistrer"
  become icon-only; below 1024 px (tablet) the panel, the export drawer and the inspector become side sheets over the view
  (rail and timeline kept).
- **Phone and tablet** (`BOTTOM_SHEET_QUERY` and `COMPACT_QUERY` in `shell.ts`, same strings as the CSS):
  - *Compact* (`max-width: 699px` or `max-height: 499px`, a phone either way up): top bar reduced to the logo (its menu), the
    project name, undo and redo (always in the bar), the format button (`FormatMenu` in `TopBar.tsx`, in the place of the
    `FormatSwitcher` row: the icon of the chosen format, a bottom sheet of the formats; both call `pickFormat`), « Plus
    d'actions » (⋯, `MoreMenu` in `TopBar.tsx`: « Rechercher un réglage », open, save; on a portrait phone the entries of the OpenFlyover menu and the format come first, and the bar has no format button) and « Exporter » with its label. A portrait phone has
    no logo and no language flag: the language is a section of « Réglages » (`PreferencesPanel`), as everywhere; in landscape the timeline starts folded, also when the phone is turned (`Timeline`: strip
    with play and time) and unfolds as a sheet over the view; panel and drawer sheets fold it (`sheetOpen`), its
    unfolding folds them (`onUnfold` → shell event `fold`): one sheet at a time. Dialogs (`Modal`) are full screen. Safe areas
    (`viewport-fit=cover` in `index.html`, `env(safe-area-inset-*)` on the shell rows and sides), `100dvh`, no page
    overscroll. A touch tablet in portrait (`max-width: 1023px` and `pointer: coarse`) also takes the « Plus d'actions »
    menu.
  - *Portrait phone* (`max-width: 699px`, after CapCut; `App` reads it with `usePhone`): from top to bottom the top
    bar, the 3D preview (`--phone-preview-h` 42dvh, `Stage.tsx`, only with a track; « Plein écran » in its right-hand column, « Outils de la vue » last,
    `useViewFull`: the stage `fixed` over the screen with its own play and ✕, as Safari on an iPhone has no full screen for
    a page; a turn to landscape while playing takes it, the turn back leaves it, Escape too), the timeline's bar as a
    slim transport row (play and time, then three named buttons, `data-testid="timeline-tools"`: « Images clés » (a sheet with the ◀ ◇ ▶
    of « Plans » and « Vitesse »), « Ajouter » (`AddSheet`: a tile for a stop, a speed portion, a text, a photo and a music, then the suggested stops) and
    « ⋯ » (`FilmOptions` with an `extra` part: playback speed, mute when there is sound, snapping, the ends of the work area at the playhead, export it, clear it); no ■,
    readout, zoom nor fold), the timeline (`Timeline` `centred`, below; its empty lanes are not drawn, `emptyLanes`), the bottom tab bar (five groups of tabs,
    `TAB_GROUPS` in `shell.ts`, a fifth of the width each; the same groups, with the same switch at the top of the panel, in the rail of
    a landscape phone and of a computer),
    the status bar. Panel, export drawer and inspector are half sheets from under the transport row, over the timeline,
    never over the preview; the panel stops above the tab bar (`bottom-14`: another tab is one touch away), the export
    drawer and the inspector go down to the status bar (sliding in, not under `prefers-reduced-motion`); the drawer keeps its start buttons at the bottom (`start-actions`, `utilities.css`). Their
    head (`SheetHandle.tsx`: grip, « Agrandir », the title of the sheet, « Terminé »; the export panels hide their own title) closes them on « Terminé » or when dragged down past a third of
    their height, a flick included (`dismissSheet`); the ✕ of the drawer and the inspector is hidden. Sheet content
    scrolls inside (`overscroll-behavior: contain`); a press on the view does not close a sheet (it does on a tablet
    side sheet). A selected block (`inspecting`) replaces the tab bar with its actions (`ui/BlockTools.tsx`, drawn by `App`:
    « Terminé » deselects, « Modifier » opens `FilmInspector` in the half sheet (`editing`, `edit` event; ✓ closes it
    and keeps the selection), « Couper » at the playhead for a text or a photo (`splitFilmItem`) and « Dupliquer » for a text or a medium
    (`duplicateFilmItem`), shown only for the blocks that take them, as X and Ctrl+D; « Supprimer », « Supprimer le plan » for the
    opening and the closing, `removeFilmItem`).
    Landscape phone: the rail stays on the side, without its fold button; the timeline strip as above.
  - *Centred timeline* (`Timeline` `centred`, portrait phone): the lanes carry half their width of blank at both
    ends, the playhead is a line fixed in the middle (drawn on the body of the lanes), so the horizontal scroll is the film
    time (`centredScrollLeft`, `centredTime` in `film/timeline.ts`): a layout effect after every render scrolls to the
    playhead (and remembers it), any other scroll (finger, momentum, wheel) seeks. The content takes `touch-action:
    pan-x pan-y`, so the browser scrolls under the finger; a press is a tap if released within 8 px (a tap on a block
    selects it, elsewhere it seeks to the tapped time); the selected block takes `touch-action: none` and drags and
    stretches as before. A touch pauses the playback. A pinch zooms around the playhead (×4 at first, so a 4 s stop
    is ~80 px wide); lane names hidden, lanes 36 px.
  - *Tab switch cost* (October 2026, headless Chromium, 390 × 844 at DPR 3, touch, CPU throttled 4×, sample loaded,
    scene idle): the sheets lie over the view, so a tab switch, an opening or a fold of the sheet never resizes the 3D
    canvas nor draws a frame. Before the `useMemo` in `App`: 437 components re-rendered and the R3F scene reconciled
    (two commits), 45 to 70 ms of click handling (one long task); after: 62 components (the tab bar, top and status
    bars), 18 to 37 ms, no long task. Left: style and layout of the shown panel (« Carte » is the largest, 10 to 15 ms
    at 4×). No `backdrop-filter` or CSS filter on the sheets or the tab bar; the sheet's `--shadow-pop` is the one
    large blur. Not measurable here: WebKit's own paint and compositing costs (iPhone).
  - *Touch* (`pointer: coarse`, any width): `--topbar-h` 56 px, `--control-h` 44 px and 44 px minimum on buttons, fields, chips, segmented
    options, tiles, menu items and timeline buttons; lanes 40 px, grips 16 px; a larger invisible hit area around ⓘ;
    16 px text in fields (iOS zooms into smaller ones); no callout or selection on the 3D canvas.
  - *No hover* (`hover: none`): tooltips do not stick after a tap (`Tip` ignores touch hover); an ⓘ shows its sentence when tapped
    (`tap`), a long press shows any other tip. Every other `:hover` style sits in `@media (hover: hover)`,
    in place (same cascade on a computer): no grey background or border left on a button after a tap.
- **Sections of the tabs** (`PanelSection.tsx`): `PanelSection` = flat collapsible section (`fold-head` utility,
  sticky header: title and, folded, its optional one-line `summary` (what is set, worded by the section's component: « Unie · 4 px · Plein »),
  the ↺ "modifié" reset button of its keys, chevron), then as last left, else open on a phone and, on a computer, open only for the first
  section of its tab (`useLayoutEffect` on mount: the others fold): open / folded
  state remembered by title in the platform storage (`FOLDS_KEY` `openflyover.folds.v1`, `parseFoldPrefs` in `shell.ts`,
  read once on mount, written on `toggle`; without storage or with an unreadable value every section opens; a title no longer used is ignored). Carte: "Fond de carte" (base map)
  (imagery, water), "Relief" (exaggeration), "Repères et points d'intérêt" (`LandmarkPanel`, absent without a track; its window of the map holds « Étiquettes » and « Limites »), « Étiquettes 3D »
  (`LabelSection`: every setting of the 3D labels, `LabelSettings`, `LabelColors`, the `labels` keys).
  Trace: « Style de la trace » (line settings, track colouring included; `TrackStyleSection`), « Marqueur » (`MarkerSection`). Réglages: « Langue », « Mode de l’interface », « Apparence », « Timeline », « Aperçu 3D » (`PreferencesPanel`).
  Météo: "Météo de la sortie" (`WeatherPanel`), "Nuages" (clouds), "Pluie et brume" (weather in the scene and its intensity;
  `WeatherSettings`). Lumière: « Ambiance » (`LooksSection`: the looks of `scene/looks.ts`, « Ambiance du film · Personnalisé » once one of their settings was changed by hand, as the render quality of the export does), "Atmosphère" (atmosphere, shadows, exposure), "Soleil" (sun time and date; `LightSettings`), « Jours et nuits » (`NightSettings`: « Montrer les nuits », « Pause à chaque nuit », « Crépuscule » / « Nuit » / « Aube » in seconds, « Lumières la nuit », « Cartes de jour »: switch, informations, titre, position (and « Position libre », `film.dayCards.free`, the `FreePosition` block of the overlay widgets), taille, couleurs et polices under « Apparence », durée, « Vue haute pendant la nuit »; `film.dayCards`),
  "Couleurs" (`GradingPanel`). Survol: "Caméra" (camera: « Mouvement », the six styles as a `ToggleButtonGroup` in a 3 × 2 grid, then « Hauteur », one slider of six stops; the fine rows below; north up),
  "Durée et rythme" (duration; duration with « − » / « + » buttons (one slider notch) around the slider and the acceleration over the recorded time (`formatSpeedUp`: elapsed time start to end, nights included, over the duration; hidden for an untimed track), film duration, « Garder la durée du survol », « Plan de situation » switches for the opening and the closing). Objectif: "Effets d'objectif" (`LensPanel`).
  The two or three essential settings of a section stay open; every other one is a `SettingRow`: one button row with
  its name and current value (iOS Settings style, `aria-expanded`), whose control stays hidden (mounted, `hidden`)
  until the row is pressed, then unfolds under it and takes the focus (the checked radio, else the first field); the
  value turns bold when one of its `paths` departs from the default (`modifiedPaths(settings, paths)` from
  `project/apply.ts`, paths `'key'` or `'key.field'`); the section's ↺ button resets it. A lone field in a row hides its
  plain label (the row names it). Rows: imagery detail, terrain source, water strength, track colouring, smoothing, width,
  dash, marker size, km markers, label size and range, landmark kinds and distance, sea render, low cloud base, cloud quality, weather intensity, exposure, sun date,
  the four grading sliders, flare, bloom radius, camera style, distance / tilt / aim / smoothing, pacing parameters, transitions; export frame rate, quality, still type. Setting
  keys and behavior unchanged. `InfoTip` (ⓘ, one-sentence `Tip`, focusable, `aria-label`) only
  on jargon: exaggeration, exposure, highlights.
  The « Ouverture » and « Clôture » inspectors (`FilmInspector`) follow it: the card then the camera shot, each with its usual settings
  open and the others in rows (« Générique », « Apparence »; « Cadrage », « Soleil »); a control that cannot act is not shown.
- **Interface modes** (`Preferences.uiMode`: `'debutant' | 'confirme' | 'expert'`, `UI_MODES` in `shell.ts`; `src/ui/uiMode.ts`): a device
  preference (`openflyover.preferences.v1`, like `previewQuality`), never part of the project. A mode hides, it changes nothing: the film is the
  same and a hidden setting keeps its value. Expert is the whole app; preferences stored before the modes have no `uiMode` and parse to
  Expert (`parsePreferences`). Rules: a part of a panel has the lowest mode that shows it (`min`: `PanelSection`, `SettingRow`,
  `ModeGate`, the groups of `ExportPanel`, the cases of `SECTIONS`); `useModeShows(min, paths)` is true when the mode reaches
  it **or** one of its `paths` (`SettingPath`, `modifiedPaths`) is not at its default value, so a modified setting shows in every mode (a
  `PanelSection` takes the `paths` of its `keys`). In the editor's panels and timeline, which only show from « Confirmé » on, `min` is `'expert'` or
  nothing; the export drawer, which « Débutant » opens too, also has `'confirme'`. What is not a setting (a PNG sequence chosen, the corrections of a track) keeps its control
  with `ModeGate also`. **« Débutant » is the express mode**, not the editor with fewer settings: `useModeTabs` gives it `EXPRESS_TABS` (`film`, `projet`,
  `reglages`) whatever is modified, and `App` draws `PlaybackBar` in place of `Timeline` (no `TimelineResizer`). The `film` tab is
  `MyFilmPanel` (« Mon film »): the length (`applyAutoFilm(id, { express: true })`: the gabarit without its format nor its message; the lit one is
  `autoFilmOf`), the format (`withPlatformPreset`, `youtube` or `vertical`), the style (`withStyleLayout`), the activity (the marker as a
  figurine) and « Personnaliser » (`uiMode: 'confirme'`). It owns no setting: the editor shows the same values. On a phone the panel opens by
  itself once there is a film (the timeline leaves its room). The other modes never show the `film` tab; `useModeTabs` takes « Objectif »
  (Expert) out of their rail unless one of its settings is modified (`HIDDEN_TABS`; `SHELL_TABS` and the search keep every tab, and `App`
  moves off an open tab that goes away). A section of an editor tab found with Ctrl+K in « Débutant » needs « Confirmé » (`searchSections`); a match of the tab `'export'` opens the export drawer instead of a section. `PanelKeys`
  (keyframes) show from Expert, or once the film has keys. Ctrl+K lists hidden sections too: `searchSections(query, tabs, mode)` gives
  `needs`, `SettingsSearch` writes « Disponible en mode … » unless the section is on the screen anyway (`isSectionShown`: a modified section
  is), and `App` turns that mode on (with a toast) when it is picked. A hint that names a section of another tab (« se règle dans
  Habillage › Compteurs ») has that name as a `SectionLink` (`PanelSection.tsx`, put in the message by `tRich`): it goes through the same `openSection`
  of `App` (given to the panels by the `SectionOpener` context), so the tab, the mode and the phone's sheet follow as for the search; the plain name in
  « Débutant » for a section of the editor. `ModeHint` ends a panel with what its mode leaves out (`shell.mode.hint.*`).
  Choice: a section of « Réglages » (`PreferencesPanel`; the top bar has no switch, a choice made once does not take its room), and
  `ModeQuestion` at the first launch (no preferences stored, tour not seen, no `navigator.webdriver`: Débutant preselected, Continuer stores it;
  the app runs in Expert behind the question). Tests: `MyFilmPanel.test.tsx`, `App.test.tsx` (rail, first launch, section links), `SettingsPanel.test.tsx`, `CameraPanel.test.tsx`,
  `OverlayPanel.test.tsx`, `Timeline.test.tsx`, `TopBar.test.tsx`, `PreferencesPanel.test.tsx`, `searchSections.test.ts`, `shell.test.ts`.
- **Lumière**: « Source de la lumière »: « Heure de la trace » (follow the track; = `sunFromTrack`, disabled with an explanation
  without timestamps; « À la suite »: every stage at its own recorded hour, the light blending across the fade junctions, see
  "Several tracks") / « Heure fixe » (one fixed time and day for the whole film, every stage included). The film track
  (`useFilmTrack`: the sequence for « À la suite ») gives the day bar and the start time. « Jours et nuits » is one switch
  (the seconds stay here in a sequence too, where they apply to the `nuit` junctions, whose inspector shows them as well; « Cartes de jour » is hidden there: the stage cards do it, with the same figure chips, `JunctionCard.fields`). In fixed time: solar-hour slider above a night / dawn / day / dusk bar with the
  sunrise and sunset marks (`solarDay` at the origin of the local frame and on the UTC day of the start of the first track, like the
  scene; standard 6 am – 6 pm day without a track); the text under the bar gives sunrise and sunset in local time when the
  first track knows its UTC offset (`Track.utcOffsetMin`, `clockHourOfSolar`), with the solar hour in the ⓘ,
  otherwise in "heure solaire" (solar time) only (no time zone database), and six shortcuts "Lever" (sunrise; first quarter hour after sunrise), "Matin" (morning)
  (halfway to noon), "Midi" (noon), "Heure dorée" (golden hour; 1 h before sunset), "Coucher" (sunset; last quarter hour before),
  "Nuit" (night; solar midnight), grayed out when the moment does not exist (polar day or night). Each shortcut is one undo
  step (`transaction`); a slider drag is one too (see "History").
- **Panel clarity**: `Switch` to turn on a whole feature (overlay and each of its elements, atmosphere, weather, landmarks, ghost
  race, credits); checkable chips (`Chip`: check mark and tinted background once
  selected, dotted if unavailable) for multiple choices (landmark types, counters); option text at weight 500,
  labels at 600. Météo: weather on two lines (outing; marker instant), tables collapsed under
  "Détails" (details); ghost race synchronization and ranking only once it is enabled. Habillage (`OverlayPanel`)
  in `PanelSection`: "Habillage" (switch, style, "Harmonie de couleurs", "Couleurs et polices" (colors and fonts) collapsed; the only ↺ "modifié" button,
  for all of `overlay`), "Titres" (titles), "Compteurs" (counters; and "Classement (« En parallèle »)" (ghost race ranking) from two tracks), "Profil et mini-carte" (profile and mini-map), "Météo, logo et texte" (weather, logo and text; absent when the overlay is off), "Crédits des
  sources" (source credits; always). Each element (`WidgetGroup`) has its switch, then its position (`WidgetPosition`: 3 × 3
  grid `AnchorPicker`, then "Position libre" with two shares in percent of the safe area, labelled from the anchor; `OffsetField` keeps a draft
  while focused, one undo step per edit),
  then up to two tabs, only those it has: "Contenu" (content: `children`) and "Style" (`style`: size, the logo's opacity,
  then its own colors and fonts). `PanelSection` accepts sections
  without `keys` (no marker). Projet: without presets, one
  line instead of an empty list. Lumière: sunrise / sunset on one line (local time if the track gives its offset,
  otherwise solar time), the matching solar time in the ⓘ of "Heure solaire". ⓘ also on the fine camera
  settings and the flyover duration. Setting keys and behavior unchanged.
- **Icons**: Lucide paths (ISC, notice in the header of `src/ui/icons.tsx`), inline SVG, only the ones used;
  format frames drawn from the ratio (`AspectIcon`).

## Internationalisation

The interface and the texts drawn into the films and posters exist in **French** (the reference, and the default),
**English**, **Spanish**, **Italian** and **German**; the code, the comments and the documentation are in English. In-house runtime, no dependency (`src/i18n`).

- **Files.** One object per domain and language: `src/i18n/<language>/<domain>.ts` (`topbar`,
  `timeline`, `inspector`, `export`, `overlay`, `poster`…), gathered by `fr/index.ts` and `en/index.ts`. A message is
  identified by `domain.key` (`t('timeline.bar.play')`). French defines the shape: `Messages = Widen<typeof fr>`
  (`messages.ts`), English is typed `Messages`, so a missing or an extra key is a compile error, and `MessageKey` is the union
  of the keys, so a typo in a key is one too. `languages.ts` is the one list of the languages (`code`, native `name`,
  `locale`), with `detectLanguage` (first browser language the app has, else French).
- **Runtime** (`index.ts`).
  - `t(key, vars?)`: the message of the current language with its `{name}` placeholders filled. A message written
    `{ one, other }` (any `Intl.PluralRules` category) is a plural: `vars.count` (a number) picks the form. `t` never formats a
    number or a date: the caller passes them formatted.
  - `useT()`: `t` for a component. It renders again when the language changes and returns a new function then, so a `useMemo`
    or `useEffect` that lists `t` among its dependencies follows the language (but a toast raised from an effect keyed on
    something else must not list `t`: it calls the module-level `t`, which reads the language at that moment).
  - `loadLanguage(code)` fetches a catalog (French is bundled, the others are `import()`ed, one chunk each, in the service
    worker's precache as every build file). `setLanguage(code)` applies at once when the catalog is in memory, otherwise once it is
    fetched (the last language asked for wins); `main.tsx` waits for the language of the preferences before the first render, so no
    text shows in the wrong language, and starts in French if the chunk cannot be fetched. Tests preload every catalog
    (`i18n/testSetup.ts`).
  - `useLanguage()`, `getLanguage()`, `setLanguage()`, `subscribeLanguage()`, `currentLocale()` (for `Intl` and `localeCompare`);
    `template(key)` (the message with its placeholders unfilled); `withLanguage(code, fn)` words something in another language
    without telling the components (the diagnostic report stays French; `code` must be French, the current language or one
    `loadLanguage` has fetched, otherwise the text is in French); `tRich(key, { link: <a/> })` (`rich.tsx`) for a message
    with React nodes in it.
  - Non-React code (film overlay, poster, export, import errors, film model) calls `t` directly: the current language lives in
    this module, set from the preferences.
- **Numbers, dates, lists** (`format.ts`, `Intl` formats cached per language): `formatNumberIntl(value, fractionDigits, minFractionDigits)` (« 1 234,5 »
  / « 1,234.5 », no sign on a zero), `decimalSeparator()`, `formatDate(value, options)` (any `Intl.DateTimeFormat` options),
  `formatList(items)` (« a, b et c » / « a, b and c »). `src/ui/format.ts` (`formatNumber`, `formatDistance`, `formatDuration`,
  `formatBytes`, `formatClock`…) builds on them and on the `format.*` messages (units: « Mo » / « MB », « D+ » / « Gain »).
- **The language** is a device preference, `Preferences.language` (`ui/shell.ts`, stored with `Preferences.appearance`). The
  top bar has the selector (`LanguageMenu`, before « Exporter »: flag and code, a menu of native names; the flags are
  inline SVG, `ui/Flag.tsx`, because Windows draws the flag emoji as two letters;
  `role="menuitemradio"`, arrows, Escape, focus back to the button). `installLanguage()` (`ui/preferences.ts`, called by `main.tsx`
  only, so the tests stay French) applies the preference now and on every change, sets `<html lang>`, and on a first run with nothing
  stored takes the first browser language the app offers (it is remembered only once the person picks one).
- **Adding a string.** Pick the domain (a new domain: a new file in every language folder, added to each `index.ts`), add the key to
  `fr/<domain>.ts` then to the other languages (the compiler lists what is missing), call `t('domain.key', { name })`. The parity test
  (`i18n.test.ts`) also checks that every language uses the same `{placeholders}` for every key and that every plural has `other`.
- **Adding a language.** Copy `fr/` to a new folder, translate every file (the compiler lists the keys left), register it in the
  `catalogs` of `index.ts` and in `LANGUAGES` (`languages.ts`: code, native name, locale) and draw its flag in `ui/Flag.tsx`.
  Nothing else: the menu, the
  preference, the plurals and the dates follow.
- **Rules.**
  - No displayed text in the code: labels, `aria-label`s, tooltips (`title`, `Tip`), placeholders, hints, toasts, errors the user
    sees, dialogs, the shortcuts help, empty states, and the texts drawn into the film (counter labels, units, card wording, credits,
    weather words, dates) all go through `t`.
  - Never build a sentence by concatenation or by a plural suffix (`+ 's'`): one message per sentence, `{count}` plurals, and
    whole variants (« photo » / « vidéo » × singular / plural) rather than a word plugged into a sentence; word order and agreement
    belong to the language.
  - Dates and numbers go through `format.ts` / `ui/format.ts`, never `toLocaleString('fr-FR')`, `toFixed(…).replace('.', ',')` or a
    hand-written month list.
  - A module-level table of labels (`Record<Id, string>`, a list of `{ id, label }`) uses getters (`get label() { return t('…') }`)
    so it follows the language without every consumer changing. Text computed once and kept (a landmark label, a default name, a
    toast) is worded when it is made; a `useMemo` that computes labels lists `t` (or `useLanguage()`) among its dependencies.
  - Not translated: the user's own data (track and project names, captions, point-of-interest names), OpenStreetMap names (the
    `name:fr` tag is preferred), file formats and units that read the same (`km`, `m`, `bpm`), proper names, and what is for the
    developer: `console` messages, internal assertion errors, the breadcrumbs and the **diagnostic report** (kept in French on purpose,
    `withLanguage('fr', …)`: it is pasted into bug reports, the dialog around it is translated), the command-line output of the
    batch render, the sample GPX, `public/manifest.webmanifest` and the service worker.
  - The documentation (README, this file, `docs/`, the user guide included) is in English and quotes the French labels of the interface (the reference language); the interface itself is available in the five languages. The user guide alone also exists in French (`docs/user-guide.fr.html`, kept in step by `scripts/check-user-guides.mjs`); it is not translated into the other languages.
- **Terminology** (English): Shot (« Plan »), Fade to black / white, Cut (« Coupe »), Hold (« Arrêt »), Keyframe (« Image clé »),
  Timeline, Lane (« Piste / ligne »), Opening / Closing card, Export, Render; Elevation gain (« D+ »), Pass (« Col »), Peak / Summit
  (« Sommet »), Hut (« Refuge »), Stage (« Étape »), Route (« Parcours »). The French wording is the reference and does not change.
- **Tests.** `i18n/i18n.test.ts` (parity of keys and placeholders, `t`, plurals, `withLanguage`, `detectLanguage`),
  `i18n/format.test.ts` (numbers, dates, lists in both languages), `ui/preferences.test.ts` (`installLanguage`), `ui/LanguageMenu.test.tsx`
  (keyboard, Escape, the choice), and `e2e/run.mjs` (« langue » scenario; the scenarios start in French through the browser language).
  The other tests run in French (`installLanguage` is not called), so they assert the same texts as before.
