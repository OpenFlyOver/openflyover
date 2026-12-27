/**
 * The playback bar of « Débutant », in place of the timeline: play or pause, the time, and a slider to move in the film. The
 * lanes (stops, texts, shots) are the editor's: they come with « Confirmé ».
 */
import { formatTimecode } from '../film/timeline'
import { useT } from '../i18n'
import { useFilmClock } from '../scene/usePacing'
import { useAppStore } from '../state/store'
import { Icon } from './icons'
import { Button, Slider } from './primitives'

export function PlaybackBar() {
  const t = useT()
  const clock = useFilmClock()
  const hasTrack = useAppStore((s) => s.tracks.length > 0)
  const playing = useAppStore((s) => s.playback.playing)
  const totalS = clock.totalTime()
  // in tenths of a second, the step of the slider: the bar is not drawn again for each frame of the film
  const timeS = useAppStore((s) => Math.floor(Math.min(s.playback.timeS ?? clock.timeAtProgress(s.playback.progress), totalS) * 10) / 10)
  const setPlaying = useAppStore((s) => s.setPlaying)
  const setProgress = useAppStore((s) => s.setProgress)
  if (!hasTrack) return null
  // the end has no film time: the playback clock then starts again from the beginning
  const seek = (s: number) => setProgress(clock.progressAtTime(s), s < totalS ? s : null)
  return (
    <div
      className="chrome-focus flex h-[var(--phone-transport-h,52px)] flex-none items-center gap-3 bg-chrome px-3 text-hint text-white"
      role="group"
      aria-label={t('timeline.bar.playTip')}
      data-testid="playback-bar"
    >
      <Button
        variant="icon"
        className="rounded-full"
        onClick={() => setPlaying(!playing)}
        aria-label={playing ? t('timeline.bar.pause') : t('timeline.bar.play')}
      >
        <Icon name={playing ? 'pause' : 'play'} size={16} />
      </Button>
      <span className="flex-none tabular-nums">
        <strong className="text-accent-light">{formatTimecode(timeS)}</strong> / {formatTimecode(totalS)}
      </span>
      <Slider
        className="min-w-0 flex-auto"
        aria-label={t('timeline.ruler.label')}
        value={timeS}
        onChange={seek}
        min={0}
        max={totalS}
        step={0.1}
        spoken={(s) => t('timeline.ruler.valueText', { time: formatTimecode(s), total: formatTimecode(totalS) })}
      />
    </div>
  )
}
