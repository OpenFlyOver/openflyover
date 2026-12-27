// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VideoEncoderKind } from '../platform/platform'
import type { CodecCandidate } from '../export/encoder'
import { withPlatformPreset } from '../export/schedule'
import { registerLoopPreview, useExportStore } from '../export/store'
import { buildTrack } from '../import/stats'
import { DEFAULT_SETTINGS, useAppStore } from '../state/store'
import { ExportPanel } from './ExportPanel'
import { setPreferences } from './preferences'
import { useToastStore } from './toast'

// the video encoder and the folder picker of the device, as each test sets them
const device = vi.hoisted(() => ({
  videoEncoder: 'webcodecs' as VideoEncoderKind,
  folders: true,
  share: null as ((file: File) => Promise<void>) | null,
  reveal: null as ((path: string) => Promise<void>) | null,
  codec: undefined as CodecCandidate | null | undefined,
}))
// no encoder here: what the device answers, unless a test leaves the question to the real one
vi.mock('../export/nativeEncoder', async (importOriginal) => {
  const original = await importOriginal<typeof import('../export/nativeEncoder')>()
  return {
    ...original,
    exportCodec: (...args: Parameters<typeof original.exportCodec>) =>
      device.codec === undefined ? original.exportCodec(...args) : Promise.resolve(device.codec),
  }
})
vi.mock('../platform', async (importOriginal) => {
  const original = await importOriginal<typeof import('../platform')>()
  return {
    ...original,
    getPlatform: () => {
      const web = original.getPlatform()
      return {
        ...web,
        capabilities: { ...web.capabilities, videoEncoder: device.videoEncoder, isDesktop: device.folders, canStreamToDisk: device.folders },
        ...(device.share && { canShareFile: () => true, shareFile: device.share }),
        ...(device.reveal && { revealFile: device.reveal }),
      }
    },
  }
})

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

beforeEach(() => {
  setPreferences({ uiMode: 'expert' })
  useAppStore.setState({ settings: DEFAULT_SETTINGS })
})

afterEach(() => {
  device.videoEncoder = 'webcodecs'
  device.folders = true
  device.share = null
  device.reveal = null
  device.codec = undefined
  useExportStore.getState().reset()
  document.body.innerHTML = ''
})

async function mount() {
  const host = document.body.appendChild(document.createElement('div'))
  await act(async () => createRoot(host).render(<ExportPanel />))
  // the « Vidéo » mode: the section shown
  const video = () => host.querySelector<HTMLElement>('section:not([hidden])')!
  const radio = (label: string, within: HTMLElement = video()) =>
    [...within.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((i) => i.labels?.[0]?.textContent === label)
  // the output of the film (« Sortie »), apart from the mode switch, whose « Vidéo » has the same name
  const output = (label: string) => radio(label, video().querySelector<HTMLElement>('[role="radiogroup"][aria-label="Sortie"]')!)
  const rows = () => [...video().querySelectorAll('[data-testid="setting-row-label"]')].map((r) => r.textContent)
  return { host, video, radio, output, rows }
}

const setVideo = (patch: Partial<typeof DEFAULT_SETTINGS.video>) =>
  act(async () => useAppStore.getState().setSetting('video', { ...useAppStore.getState().settings.video, ...patch }))

describe('ExportPanel, « Vidéo »: what each output sets', () => {
  it('one radio group « Vidéo » / « Séquence d’images PNG » / « Habillage seul », one choice at a time', async () => {
    const { output, video } = await mount()
    expect(output('Vidéo')!.checked).toBe(true)
    // above « Encodage », whose fields it changes
    const text = video().textContent!
    expect(text.indexOf('Sortie')).toBeLessThan(text.indexOf('Encodage'))
    await act(async () => output('Séquence d’images PNG')!.click())
    expect(output('Séquence d’images PNG')!.checked).toBe(true)
    await act(async () => output('Habillage seul (fond transparent)')!.click())
    expect(output('Habillage seul (fond transparent)')!.checked).toBe(true)
    expect(output('Séquence d’images PNG')!.checked).toBe(false)
    await act(async () => output('Vidéo')!.click())
    expect(output('Vidéo')!.checked).toBe(true)
    expect(output('Habillage seul (fond transparent)')!.checked).toBe(false)
  })

  it('without a folder picker, « Séquence d’images PNG » is disabled and a sentence says why', async () => {
    device.folders = false
    const { output, video } = await mount()
    expect(output('Séquence d’images PNG')!.disabled).toBe(true)
    expect(video().textContent).toContain('Choisir un dossier n’est pas possible dans ce navigateur')
  })

  it('« Habillage seul » hides the codec (always VP9) but keeps the bitrate and the quality that sets it', async () => {
    const { radio, output, rows, video } = await mount()
    expect(rows()).toContain('Codec')
    await act(async () => output('Habillage seul (fond transparent)')!.click())
    expect(rows()).not.toContain('Codec')
    expect(radio('Selon la qualité')!.disabled).toBe(false)
    expect(radio('Standard')).toBeDefined()
    expect(video().querySelector('[aria-label*="la qualité ne règle que le débit vidéo"]')).not.toBeNull()
    // a bitrate set by hand: its slider shows, the quality then sets nothing
    await setVideo({ manualBitrate: true })
    expect(video().textContent).toContain('Débit manuel')
    expect(radio('Standard')).toBeUndefined()
    expect(video().textContent).toContain('la qualité de rendu ne compte pas')
  })

  it('« Brouillon rapide » next to « Exporter la vidéo » for the video only, with its hint', async () => {
    const { output, video } = await mount()
    const draft = () => [...video().querySelectorAll('button')].find((b) => b.textContent === 'Brouillon rapide')
    expect(draft()).toBeDefined()
    // no track loaded: disabled like « Exporter la vidéo »
    expect(draft()!.disabled).toBe(true)
    expect(video().textContent).toContain('pour vérifier le cadrage, le rythme et les textes')
    await act(async () => output('Séquence d’images PNG')!.click())
    expect(draft()).toBeUndefined()
    expect(video().textContent).toContain('Exporter les images')
    expect(video().textContent).not.toContain('Exporter la vidéo')
    await act(async () => output('Habillage seul (fond transparent)')!.click())
    expect(draft()).toBeUndefined()
    expect(video().textContent).not.toContain('pour vérifier le cadrage')
  })

  it('« Étendue »: the work area can be picked only while the timeline has one, and the button says what it exports', async () => {
    const { host, video } = await mount()
    const zone = () =>
      [...host.querySelectorAll<HTMLInputElement>('section:not([hidden]) input[type="radio"]')].find((i) =>
        i.labels?.[0]?.textContent?.startsWith('Zone de lecture'),
      )!
    const primary = () => [...video().querySelectorAll('button')].some((b) => b.textContent === 'Exporter l’extrait')
    // no area: the choice is there, disabled, with the way to get one
    expect(zone().disabled).toBe(true)
    expect(video().textContent).toContain('menu « ⋯ » de la timeline, ou touches I et O')
    // an area shorter than the minimum is no area (`clampWorkArea`)
    await act(async () => useAppStore.getState().setWorkArea({ inS: 2, outS: 2.1 }))
    expect(zone().disabled).toBe(true)
    await act(async () => useAppStore.getState().setWorkArea({ inS: 2, outS: 6 }))
    expect(zone().labels?.[0]?.textContent).toBe('Zone de lecture · 0:02 – 0:06')
    expect(primary()).toBe(false)
    await act(async () => zone().click())
    expect(useAppStore.getState().exportWorkArea).toBe(true)
    expect(primary()).toBe(true)
    // the area removed on the timeline: the export is the whole film again, also for the next area
    await act(async () => useAppStore.getState().setWorkArea(null))
    expect(primary()).toBe(false)
    await act(async () => useAppStore.getState().setWorkArea({ inS: 1, outS: 9 }))
    expect(useAppStore.getState().exportWorkArea).toBe(false)
    // « Exporter l'extrait » of the timeline: the zone is chosen, and the draft says it is the extract
    await act(async () => useAppStore.getState().askExportZone())
    expect(primary()).toBe(true)
    expect(video().textContent).toContain('Brouillon rapide : l’extrait')
    await act(async () => useAppStore.getState().setWorkArea(null))
  })

  it('below « Expert », the H.264 of a platform preset does not bring « Encodage », unless the device cannot encode it', async () => {
    setPreferences({ uiMode: 'confirme' })
    device.codec = { container: 'mp4', codec: 'avc' }
    const { video } = await mount()
    const encoding = () => [...video().querySelectorAll('h3')].some((h) => h.textContent === 'Encodage')
    await setVideo(withPlatformPreset(DEFAULT_SETTINGS.video, 'youtube'))
    expect(encoding()).toBe(false)
    await setVideo({ codec: 'hevc' })
    expect(encoding()).toBe(true)
    device.codec = null
    await setVideo({ codec: 'avc' })
    expect(encoding()).toBe(true)
  })

  it('without any video encoder, hides « Encodage » and keeps the alert', async () => {
    device.videoEncoder = null
    const { video } = await mount()
    expect(video().textContent).not.toContain('Encodage')
    expect(video().querySelector('[role="alert"]')).not.toBeNull()
  })
})

describe('ExportPanel, the film once exported', () => {
  const written = new File(['film'], 'sortie.mp4', { type: 'video/mp4' })
  const done = () =>
    useExportStore.setState({
      phase: 'done',
      result: { url: null, fileName: 'sortie.mp4', file: async () => written, mimeType: 'video/mp4', sizeBytes: 4, codec: 'mp4/avc', incompleteFrames: 0 },
    })
  const shareButton = (host: HTMLElement) => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Partager')

  it('« Partager » hands the file written to disk to the share sheet, where the browser shares files', async () => {
    device.share = vi.fn(async () => undefined)
    const { host } = await mount()
    await act(async () => done())
    await act(async () => shareButton(host)!.click())
    expect(device.share).toHaveBeenCalledWith(written)
  })

  it('no « Partager » where the browser does not share files', async () => {
    const { host } = await mount()
    await act(async () => done())
    expect(host.textContent).toContain('sortie.mp4')
    expect(shareButton(host)).toBeUndefined()
  })

  it('« Ouvrir le dossier » says so when the folder does not open', async () => {
    device.reveal = vi.fn(async () => Promise.reject(new Error('no file manager')))
    const { host } = await mount()
    await act(async () => done())
    await act(async () => useExportStore.setState((s) => ({ result: { ...s.result!, path: '/films/sortie.mp4' } })))
    await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Ouvrir le dossier')!.click())
    expect(device.reveal).toHaveBeenCalledWith('/films/sortie.mp4')
    expect(useToastStore.getState().toasts.at(-1)).toMatchObject({ kind: 'error', text: "Impossible d'ouvrir le dossier." })
  })
})

describe('ExportPanel, an export that failed', () => {
  const button = (host: HTMLElement, label: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.startsWith(label))

  it('offers « Réessayer » when nothing can be resumed, « Reprendre » when frames were kept', async () => {
    const { host } = await mount()
    await act(async () => useExportStore.getState().fail('disque plein'))
    expect(host.textContent).toContain('disque plein')
    expect(button(host, 'Réessayer')).toBeDefined()
    expect(button(host, 'Reprendre')).toBeUndefined()
    await act(async () => useExportStore.getState().fail('disque plein', 12))
    expect(button(host, 'Réessayer')).toBeUndefined()
    expect(button(host, 'Reprendre')).toBeDefined()
  })
})

describe('ExportPanel, « Plusieurs formats »', () => {
  it('« Un film par trace » disabled says why in a visible sentence', async () => {
    device.folders = false
    const { host, radio } = await mount()
    await act(async () => radio('Plusieurs formats')!.click())
    const batch = host.querySelector<HTMLElement>('section:not([hidden])')!
    expect(radio('Un film par trace', batch)!.disabled).toBe(true)
    expect(batch.textContent).toContain('Un film par trace » écrit dans un dossier')
  })
})

describe('ExportPanel, « Boucle »', () => {
  it('frames the turn: automatic by default, within what the relief allows, shown in the preview, the film again after', async () => {
    const preview = { show: vi.fn(async () => ({ pitchDeg: 28, minPitchDeg: 12, maxDistance: 1.2 })), hide: vi.fn() }
    const unregister = registerLoopPreview(preview)
    const point = (lon: number) => ({ lon, lat: 45.5, ele: 1000 })
    useAppStore.setState({ tracks: [buildTrack({ name: 'T', segments: [{ points: [point(6.5), point(6.52)] }], waypoints: [] } as never)] })
    const { video, radio } = await mount()
    expect(preview.show).not.toHaveBeenCalled()
    await act(async () => radio('Boucle')!.click())
    expect(preview.show).toHaveBeenCalledTimes(1)
    const [distance, pitch] = video().querySelectorAll<HTMLInputElement>('input[type="range"]')
    expect([distance.max, pitch.min, pitch.value]).toEqual(['1.2', '12', '28'])
    expect(video().textContent).toContain('Auto · 28°')
    await act(async () => useAppStore.getState().setSetting('loop', { distance: 0.5, pitchDeg: 18 }))
    expect(preview.show).toHaveBeenCalledTimes(2)
    expect(video().textContent).toContain('×0,5')
    expect(video().textContent).toContain('18°')
    expect(preview.hide).not.toHaveBeenCalled()
    await act(async () => radio('Vidéo')!.click())
    expect(preview.hide).toHaveBeenCalledTimes(1)
    unregister()
    useAppStore.setState({ tracks: [] })
  })

  it('takes the format of « Vidéo », 12 s, and has one button; it says why when there is no sun to show', async () => {
    const { video, radio } = await mount()
    await act(async () => radio('Boucle')!.click())
    expect(video().textContent).toContain('12 s · ')
    expect(video().textContent).toContain('Exporter la boucle')
    // the switch between the modes alone
    expect(video().querySelectorAll('[role="radiogroup"]')).toHaveLength(1)
    await act(async () => useAppStore.getState().setSetting('atmosphere', false))
    expect(video().textContent).toContain('Activez l’atmosphère')
    expect([...video().querySelectorAll('button')].find((b) => b.textContent === 'Exporter la boucle')!.disabled).toBe(true)
  })
})
