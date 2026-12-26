/**
 * Named presets of settings, kept in the platform storage (localStorage). Every storage access is wrapped in try/catch:
 * without storage (private browsing, blocked site data, quota) the presets still work for the session, from memory.
 *
 * A preset keeps every setting or one family of them (`PRESET_SCOPES`). A full one keeps the opening and closing shots
 * of the film, not its stops, texts and media (they belong to the track of the project it was saved from), and of the
 * poster the style, not the format, title and figures. Applying one never changes the sun's date, the landmarks hidden
 * or pinned one by one nor the boundaries: they are about one outing.
 */
import type { Film } from '../film/model'
import { getPlatform } from '../platform'
import type { OverlaySettings } from '../overlay/settings'
import type { PosterSettings } from '../poster/settings'
import type { Settings } from '../state/store'
import { sanitizeSettings } from './document'
import { currentLocale, t } from '../i18n'

export const PRESETS_STORAGE_KEY = 'openflyover.presets.v1'
export const PRESET_NAME_MAX = 60

/** Settings saved in a preset: the film reduced to its shots, the poster to its style. */
export type PresetSettings = Omit<Partial<Settings>, 'film' | 'poster'> & {
  film?: Pick<Film, 'opening' | 'closing'>
  poster?: Pick<PosterSettings, 'style'>
}

/**
 * What a preset keeps: every setting, or one family that can be saved and applied on its own (a map style, a
 * track look, an overlay theme, a camera shot); applying it leaves the other settings as they are.
 */
export const PRESET_SCOPES = ['tout', 'carte', 'trace', 'habillage', 'prise-de-vue'] as const
export type PresetScope = (typeof PRESET_SCOPES)[number]

export const PRESET_SCOPE_LABELS: Record<PresetScope, string> = {
  get tout() {
    return t('project.presets.scope.tout')
  },
  get carte() {
    return t('project.presets.scope.carte')
  },
  get trace() {
    return t('project.presets.scope.trace')
  },
  get habillage() {
    return t('project.presets.scope.habillage')
  },
  get 'prise-de-vue'() {
    return t('project.presets.scope.prise-de-vue')
  },
}

/** Settings of each family ('tout': every setting). */
export const PRESET_SCOPE_KEYS: Record<Exclude<PresetScope, 'tout'>, readonly (keyof Settings)[]> = {
  carte: [
    'terrainSourceId',
    'imagerySourceId',
    'imageryDate',
    'imageryZoomOffset',
    'imageryGrading',
    'exaggeration',
    'atmosphere',
    'shadows',
    'cloudShadows',
    'nightLightEv',
    'nightLights',
    'grading',
    'lens',
    'weatherScene',
    'clouds',
    'water',
    'snow',
    'forest',
  ],
  trace: ['trackColorBy', 'trackLegendAnchor', 'trackLegendShown', 'trackLegendFree', 'trackStyle', 'trackTail', 'trackRibbon', 'marker', 'markerValue'],
  // the 3D labels are set in Carte › Étiquettes 3D; they stay in this family with their colours, which are in the overlay
  habillage: ['overlay', 'labels'],
  'prise-de-vue': ['camera', 'sunHour', 'sunFromTrack', 'exposureEv'],
}

export interface Preset {
  name: string
  /** as saved; may miss keys added since, or hold values that are no longer valid */
  settings: PresetSettings
  /** the family it keeps; absent = every setting (presets saved before the families) */
  scope?: PresetScope
}

export interface PresetStore {
  /** sorted by name (French collation) */
  list(): Preset[]
  /**
   * create or replace the preset named `name` (trimmed); throws on an empty name. False when the storage refused
   * it (full or blocked): the preset still works for this session.
   */
  save(name: string, settings: Settings, scope?: PresetScope): boolean
  /** put `preset` back as it was (a replaced or deleted one); false when the storage refused */
  restore(preset: Preset): boolean
  remove(name: string): void
}

/** `setItem` may answer false (platform storage) or throw (Storage) when it cannot store. */
type StorageLike = Pick<Storage, 'getItem'> & { setItem(key: string, value: string): boolean | void }

export function normalizePresetName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').slice(0, PRESET_NAME_MAX)
}

/**
 * Settings of `preset` over `base`: valid saved values win, keys missing from the preset (settings added
 * since it was saved) or invalid keep their value from `base` (the current settings).
 */
export function presetSettings(preset: Preset, base: Settings): Settings {
  const raw: Record<string, unknown> = { ...preset.settings }
  const { film, poster } = preset.settings as Record<string, unknown>
  // only the shots (presets saved with a whole film included): the stops, texts and media stay those of `base`
  if (film !== null && typeof film === 'object') {
    const { opening, closing } = film as Partial<Film>
    raw.film = { ...base.film, opening, closing }
  }
  // only the style: the format, title and figures stay those of `base`
  if (poster !== null && typeof poster === 'object') raw.poster = { ...base.poster, style: (poster as Partial<PosterSettings>).style }
  const sanitized = sanitizeSettings(raw, base).settings
  // about one outing, not a look: the date of the sun, the landmarks hidden or pinned one by one, the boundaries and the framing of « Boucle » stay those of `base`
  const settings = {
    ...sanitized,
    sunDate: base.sunDate,
    landmarks: { ...sanitized.landmarks, hiddenIds: base.landmarks.hiddenIds, pinnedIds: base.landmarks.pinnedIds },
    boundaries: base.boundaries,
    loop: base.loop,
  }
  // the overlay's look, not the words and pictures of the project: its titles, lines, credits and logo images stay those of `base`
  return 'overlay' in raw ? { ...settings, overlay: withOverlayContentOf(settings.overlay, base.overlay) } : settings
}

/** `overlay` with the texts and pictures of `content`: the titles, subtitle, free lines, credits, free text and logo images. */
function withOverlayContentOf(overlay: OverlaySettings, content: OverlaySettings): OverlaySettings {
  const { title, subtitle, line, image } = content.title
  const end = { ...overlay.end, title: content.end.title, line: content.end.line, image: content.end.image, credits: content.end.credits }
  for (const key of ['line', 'image', 'credits'] as const) if (end[key] === undefined) delete end[key]
  const opening = { ...overlay.title, title, subtitle, line, image }
  for (const key of ['line', 'image'] as const) if (opening[key] === undefined) delete opening[key]
  return {
    ...overlay,
    title: opening,
    end,
    text: { ...overlay.text, text: content.text.text },
    logos: content.logos.map((logo, i) => ({ ...(overlay.logos[i] ?? logo), image: logo.image })),
  }
}

/** A stored or imported preset: a name, settings, a known family (its values are checked when applied, `presetSettings`). */
function isPreset(p: unknown): p is Preset {
  if (p === null || typeof p !== 'object') return false
  const { name, settings, scope } = p as Record<string, unknown>
  return (
    typeof name === 'string' &&
    name !== '' &&
    typeof settings === 'object' &&
    settings !== null &&
    (scope === undefined || (PRESET_SCOPES as readonly unknown[]).includes(scope))
  )
}

function readPresets(storage: StorageLike | null): Preset[] {
  try {
    const raw: unknown = JSON.parse(storage?.getItem(PRESETS_STORAGE_KEY) ?? '[]')
    if (!Array.isArray(raw)) return []
    return raw.filter(isPreset)
  } catch {
    return []
  }
}

/** Marker and version of a presets file (« Exporter les préréglages… »): any other JSON is refused. */
export const PRESETS_FILE_KIND = 'openflyover-presets'
export const PRESETS_FILE_VERSION = 1
export const PRESETS_FILE_NAME = 'presets.openflyover.json'

/** Every preset of `presets` as one file, to take them to another device. */
export function serializePresets(presets: readonly Preset[]): string {
  return JSON.stringify({ kind: PRESETS_FILE_KIND, version: PRESETS_FILE_VERSION, presets }, null, 2)
}

/** The valid presets of a presets file; throws, with a message for the user, on any other file (or a newer version). */
export function parsePresetsFile(text: string): Preset[] {
  let file: unknown
  try {
    file = JSON.parse(text)
  } catch {
    file = null
  }
  const { kind, version, presets } = (file ?? {}) as Record<string, unknown>
  if (kind !== PRESETS_FILE_KIND || typeof version !== 'number' || version > PRESETS_FILE_VERSION || !Array.isArray(presets)) {
    throw new Error(t('project.presets.notPresetsFile'))
  }
  return presets
    .filter(isPreset)
    .map((p) => ({ ...p, name: normalizePresetName(p.name) }))
    .filter((p) => p.name !== '')
}

/**
 * Put `imported` in `store`. A preset with the name of one already there replaces it, as « Enregistrer » does with a
 * name in use: `replaced` (the presets as they were) and `added` (the new names) let « Annuler » undo it.
 */
export function mergePresets(store: PresetStore, imported: readonly Preset[]): { added: string[]; replaced: Preset[]; stored: boolean } {
  const kept = new Map(store.list().map((p) => [p.name, p]))
  const added: string[] = []
  const replaced: Preset[] = []
  let stored = true
  // the last of a name wins, as in the store
  for (const preset of new Map(imported.map((p) => [p.name, p])).values()) {
    const old = kept.get(preset.name)
    if (old) replaced.push(old)
    else added.push(preset.name)
    stored = store.restore(preset) && stored
  }
  return { added, replaced, stored }
}

export function createPresetStore(storage: StorageLike | null): PresetStore {
  let presets = readPresets(storage)
  /** false when the storage refused: the presets stay in memory for this session */
  const write = (): boolean => {
    try {
      return storage !== null && storage.setItem(PRESETS_STORAGE_KEY, JSON.stringify(presets)) !== false
    } catch {
      return false
    }
  }
  return {
    list: () => [...presets].sort((a, b) => a.name.localeCompare(b.name, currentLocale())),
    save(name, settings, scope = 'tout') {
      const clean = normalizePresetName(name)
      if (!clean) throw new Error(t('project.presets.nameRequired'))
      const preset: Preset =
        scope === 'tout'
          ? {
              name: clean,
              settings: {
                ...settings,
                boundaries: [],
                film: { opening: settings.film.opening, closing: settings.film.closing },
                poster: { style: settings.poster.style },
              },
            }
          : { name: clean, scope, settings: Object.fromEntries(PRESET_SCOPE_KEYS[scope].map((key) => [key, settings[key]])) as PresetSettings }
      presets = [...presets.filter((p) => p.name !== clean), preset]
      return write()
    },
    restore(preset) {
      presets = [...presets.filter((p) => p.name !== preset.name), preset]
      return write()
    },
    remove(name) {
      presets = presets.filter((p) => p.name !== name)
      write()
    },
  }
}

/** The platform storage (same key as when it was localStorage directly: the presets already saved are kept). */
function platformStorage(): StorageLike {
  const storage = getPlatform().storage
  return { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value) }
}

let appPresets: PresetStore | null = null

/** Presets of the page, backed by the platform storage. */
export function getPresetStore(): PresetStore {
  appPresets ??= createPresetStore(platformStorage())
  return appPresets
}
