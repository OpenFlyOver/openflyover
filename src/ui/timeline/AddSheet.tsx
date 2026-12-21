/**
 * « Ajouter » of a phone upright: a bottom sheet with a tile per kind of item (an icon and one short word), then the stops
 * the track suggests as a short list. Apart from Timeline.tsx: it lists what the timeline gives it and closes after a pick.
 */
import { useT } from '../../i18n'
import { Icon } from '../icons'
import type { IconName } from '../icons'
import { Popover } from '../primitives'
import type { PopoverProps } from '../primitives'

export interface AddTile {
  id: string
  /** one short word (already translated) */
  label: string
  icon: IconName
  disabled?: boolean
  onSelect(): void
}

export interface AddStop {
  id: string
  label: string
  /** where on the track (already formatted) */
  detail: string
  /** it has its stop already: picking it selects that stop */
  done: boolean
  onSelect(): void
}

const TILE =
  'flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 rounded-md bg-white/10 px-0.5 text-[12px] font-semibold text-white outline-none active:bg-white/20 focus-visible:outline-2 focus-visible:outline-white disabled:opacity-45'
const STOP = 'overlay-item w-full justify-between'

export function AddSheet({ tiles, stops, trigger }: { tiles: readonly AddTile[]; stops: readonly AddStop[]; trigger: PopoverProps['trigger'] }) {
  const t = useT()
  return (
    <Popover label={t('timeline.bar.add')} placement="top end" sheet trigger={trigger}>
      {(close) => {
        const pick = (onSelect: () => void) => () => {
          close()
          onSelect()
        }
        return (
          <div className="flex flex-col gap-3 p-3 text-body text-white">
            <div className="grid grid-cols-5 gap-1.5">
              {tiles.map((tile) => (
                <button key={tile.id} type="button" className={TILE} disabled={tile.disabled} onClick={pick(tile.onSelect)}>
                  <Icon name={tile.icon} size={24} />
                  <span className="max-w-full truncate">{tile.label}</span>
                </button>
              ))}
            </div>
            {stops.length > 0 && (
              <section aria-label={t('timeline.bar.suggestedStops')}>
                <p className="px-3 pb-1 text-[12px] font-semibold text-glacier">{t('timeline.bar.suggestedStops')}</p>
                {stops.map((stop) => (
                  <button key={stop.id} type="button" className={STOP} onClick={pick(stop.onSelect)}>
                    <span className="flex min-w-0 items-center gap-2">
                      <Icon name="map-pin" size={16} />
                      <span className="truncate">{stop.label}</span>
                    </span>
                    <span className="flex flex-none items-center gap-2 text-glacier">
                      {stop.detail}
                      {stop.done && <Icon name="check" size={16} />}
                    </span>
                  </button>
                ))}
              </section>
            )}
          </div>
        )
      }}
    </Popover>
  )
}
