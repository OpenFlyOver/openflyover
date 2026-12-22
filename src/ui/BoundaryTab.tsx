import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { errorMessage } from '../core/errors'
import type { Track } from '../core/types'
import { trackPathOf } from '../flyover/path'
import { useT } from '../i18n'
import type { MessageKey } from '../i18n'
import { BOUNDARY_COLOR, BOUNDARY_NAME_MAX, MAX_BOUNDARIES } from '../osm/boundaries'
import type { Boundary } from '../osm/boundaries'
import { boundaryArea, fetchBoundaries, readBoundaryFile, searchBoundary } from '../osm/boundarySearch'
import type { BoundaryKind, BoundaryShape } from '../osm/boundarySearch'
import { osmAttribution } from '../osm/overpass'
import { useAppStore } from '../state/store'
import { Icon } from './icons'
import { TileMap } from './LandmarkMap'
import type { MapLine } from './LandmarkMap'
import { Button, Checkbox, ColorField, TextField, Tip } from './primitives'
import { pickFiles } from './projectActions'

const KIND_LABELS: Record<BoundaryKind, MessageKey> = {
  country: 'landmarks.boundary.kind.country',
  region: 'landmarks.boundary.kind.region',
  county: 'landmarks.boundary.kind.county',
  parc: 'landmarks.regionKind.parc',
  protege: 'landmarks.regionKind.protege',
  admin: 'landmarks.regionKind.admin',
}
/** A boundary offered on the map, and the one pointed at in the list. */
const OFFERED_COLOR = '#2557D6'
const POINTED_COLOR = '#FFC53D'

/** The boundaries around the track, as the tab loads them. */
type Around = { status: 'loading' | 'ready' | 'partial' | 'failed'; shapes: BoundaryShape[] }
const LOADING: Around = { status: 'loading', shapes: [] }

const nothing = () => {}
const NONE: readonly never[] = []

/** A boundary of the film: its name on the relief (empty: none), its colour, dashed or solid, and the cross that removes it. */
function ChosenBoundary({ boundary, onChange, onRemove }: { boundary: Boundary; onChange(change: Partial<Boundary>): void; onRemove(): void }) {
  const t = useT()
  const name = boundary.name || t('landmarks.boundary.unnamed')
  return (
    <li className="flex flex-wrap items-center gap-x-2 rounded-sm bg-surface-control p-1" data-testid="boundary-chosen">
      <ColorField dot label={t('landmarks.boundary.color', { name })} value={boundary.color} onChange={(color) => onChange({ color })} />
      <TextField
        className="min-w-0 flex-1"
        aria-label={t('landmarks.boundary.name')}
        placeholder={t('landmarks.poiNamePlaceholder')}
        maxLength={BOUNDARY_NAME_MAX}
        value={boundary.name}
        onChange={(next) => onChange({ name: next })}
      />
      <Tip text={t('landmarks.boundary.remove', { name })} side="left">
        <Button variant="icon" aria-label={t('landmarks.boundary.remove', { name })} onClick={onRemove}>
          <Icon name="x" size={16} />
        </Button>
      </Tip>
      <Checkbox className="basis-full" checked={boundary.dash === 'tirets'} onChange={(on) => onChange({ dash: on ? 'tirets' : 'plein' })}>
        {t('marker.dash.tirets')}
      </Checkbox>
    </li>
  )
}

/**
 * « Limites », the second tab of the window of the map: the boundaries drawn on the relief (`settings.boundaries`). Those
 * around the track are asked to OpenStreetMap when the tab opens, drawn on the map and listed beside it; a click on one, in
 * either, puts it in the film or takes it out. « Chercher une limite » finds one by its name, « Importer un fichier » reads
 * one from a file. The boundaries of the film come first in the list, with their name, colour and dashes.
 */
export function BoundaryTab({ track, progress }: { track: Track; progress: number }) {
  const t = useT()
  const boundaries = useAppStore((s) => s.settings.boundaries)
  const setSetting = useAppStore((s) => s.setSetting)
  const area = useMemo(() => boundaryArea(track.bounds), [track.bounds])
  const [around, setAround] = useState(LOADING)
  const [tries, setTries] = useState(0)
  /** found by their name, listed before the others */
  const [found, setFound] = useState<BoundaryShape[]>([])
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  /** what the last search, file or choice has to say */
  const [notice, setNotice] = useState<string | null>(null)
  /** the boundary pointed at in the list, stronger on the map */
  const [pointed, setPointed] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    // the first areas while Overpass is late, unless it has answered since
    const onPartial = (shapes: BoundaryShape[]) => setAround((now) => (now.status === 'loading' && !controller.signal.aborted ? { ...now, shapes } : now))
    fetchBoundaries(area, onPartial, controller.signal).then(
      ({ shapes, partial }) => !controller.signal.aborted && setAround({ status: partial ? 'partial' : 'ready', shapes }),
      () => !controller.signal.aborted && setAround({ status: 'failed', shapes: [] }),
    )
    return () => controller.abort()
  }, [area, tries])

  const offered = useMemo(() => {
    const chosen = new Set(boundaries.map((b) => b.id))
    return [...new Map([...found, ...around.shapes].map((s) => [s.id, s])).values()].filter((s) => !chosen.has(s.id))
  }, [boundaries, found, around])
  const lines = useMemo(
    (): MapLine[] => [
      ...boundaries.map((b) => ({ id: b.id, lines: b.lines, color: b.color, dashed: b.dash === 'tirets', strong: true })),
      ...offered.map((s) => ({ id: s.id, lines: s.lines, color: s.id === pointed ? POINTED_COLOR : OFFERED_COLOR, dashed: false, strong: s.id === pointed })),
    ],
    [boundaries, offered, pointed],
  )

  const add = ({ id, name, lines }: BoundaryShape) => {
    // read now: a file or a search answers later than the render that asked for it
    const now = useAppStore.getState().settings.boundaries
    if (now.length >= MAX_BOUNDARIES) return setNotice(t('landmarks.boundary.full', { max: MAX_BOUNDARIES }))
    setNotice(null)
    setPointed(null)
    setSetting('boundaries', [...now, { id, name: name.slice(0, BOUNDARY_NAME_MAX), color: BOUNDARY_COLOR, dash: 'tirets', lines }])
  }
  const remove = (id: string) =>
    setSetting(
      'boundaries',
      boundaries.filter((b) => b.id !== id),
    )
  const toggle = (id: string) => {
    const shape = offered.find((s) => s.id === id)
    if (shape) add(shape)
    else remove(id)
  }
  const search = async () => {
    if (query.trim() === '' || searching) return
    setSearching(true)
    setNotice(null)
    try {
      const shapes = await searchBoundary(query.trim(), area)
      setFound(shapes)
      if (shapes.length === 0) setNotice(t('landmarks.boundary.notFound'))
    } catch {
      setNotice(t('landmarks.boundary.searchFailed'))
    }
    setSearching(false)
  }
  const importFile = async () => {
    const [file] = await pickFiles({ filters: [{ name: t('landmarks.boundary.files'), extensions: ['geojson', 'json', 'gpx', 'kml'] }] })
    if (!file) return
    try {
      add(await readBoundaryFile(file, area))
    } catch (error) {
      setNotice(errorMessage(error))
    }
  }

  const status: Record<Around['status'], ReactNode> = {
    loading: t('landmarks.boundary.loading'),
    ready: around.shapes.length === 0 && t('landmarks.boundary.none'),
    partial: t('landmarks.boundary.partial'),
    failed: t('landmarks.boundary.failed'),
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <form
          className="flex min-w-60 flex-1 items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void search()
          }}
        >
          <TextField
            className="min-w-0 flex-1"
            type="search"
            label={t('landmarks.boundary.search')}
            placeholder={t('landmarks.boundary.searchExample')}
            value={query}
            onChange={setQuery}
          />
          <Button type="submit" disabled={searching || query.trim() === ''}>
            {t('landmarks.boundary.searchGo')}
          </Button>
        </form>
        <Tip text={t('landmarks.boundary.importTip')}>
          <Button onClick={() => void importFile()}>
            <Icon name="folder-open" size={16} />
            {t('landmarks.boundary.import')}
          </Button>
        </Tip>
      </div>
      <p className="type-hint empty:hidden" role="status" aria-live="polite">
        {searching ? t('landmarks.boundary.searching') : notice}
      </p>
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_300px]">
        <TileMap
          track={track}
          path={trackPathOf(track)}
          label={t('landmarks.boundary.map')}
          hint={t('landmarks.boundary.mapHint')}
          area={area}
          lines={lines}
          onLine={toggle}
          progress={progress}
          maxDistanceM={0}
          items={NONE}
          selectedId={null}
          onSelect={nothing}
          tool="choose"
          onToggle={nothing}
          zoneIds={NONE}
          onZone={nothing}
        />
        <div className="flex min-w-0 flex-col gap-3 sm:max-h-[400px] sm:overflow-y-auto">
          {boundaries.length > 0 && (
            <section className="field">
              <h3 className="type-label">{t('landmarks.boundary.inFilm')}</h3>
              <ul className="flex flex-col gap-1">
                {boundaries.map((boundary) => (
                  <ChosenBoundary
                    key={boundary.id}
                    boundary={boundary}
                    onRemove={() => remove(boundary.id)}
                    onChange={(change) =>
                      setSetting(
                        'boundaries',
                        boundaries.map((b) => (b.id === boundary.id ? { ...b, ...change } : b)),
                      )
                    }
                  />
                ))}
              </ul>
            </section>
          )}
          <section className="field">
            <h3 className="type-label">{t('landmarks.boundary.around')}</h3>
            <p className="type-hint empty:hidden" role="status" aria-live="polite">
              {status[around.status]}
            </p>
            {(around.status === 'failed' || around.status === 'partial') && (
              <Button
                size="sm"
                className="self-start"
                onClick={() => {
                  setAround(LOADING)
                  setTries((n) => n + 1)
                }}
              >
                {t('common.retry')}
              </Button>
            )}
            <ul className="flex flex-col">
              {offered.map((shape) => (
                <li key={shape.id}>
                  <button
                    type="button"
                    className="flex min-h-control w-full cursor-pointer items-center gap-2 rounded-sm px-1 py-1 text-left text-text-1 hover:bg-surface-control"
                    data-testid="boundary-offered"
                    onClick={() => add(shape)}
                    onPointerEnter={() => setPointed(shape.id)}
                    onPointerLeave={() => setPointed(null)}
                    onFocus={() => setPointed(shape.id)}
                    onBlur={() => setPointed(null)}
                  >
                    <Icon name="plus" size={16} />
                    <span className="min-w-0 flex-1">
                      {shape.name}
                      {shape.kind && <span className="type-hint block">{t(KIND_LABELS[shape.kind])}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
      <p className="type-hint">
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
          {osmAttribution()}
        </a>
      </p>
    </div>
  )
}
