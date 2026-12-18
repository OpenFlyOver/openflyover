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
  const playback = useAppStore((s) => s.playback)
  const setPlaying = useAppStore((s) => s.setPlaying)
  const setProgress = useAppStore((s) => s.setProgress)
  if (!hasTrack) return null
  const totalS = clock.totalTime()
  const timeS = Math.min(playback.timeS ?? clock.timeAtProgress(playback.progress), totalS)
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
        onClick={() => setPlaying(!playback.playing)}
        aria-label={playback.playing ? t('timeline.bar.pause') : t('timeline.bar.play')}
      >
        <Icon name={playback.playing ? 'pause' : 'play'} size={16} />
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
