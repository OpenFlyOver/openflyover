/**
 * « Harmonie de couleurs »: the table of the sets of colours made to go together, for the whole film (`project/harmony.ts`
 * applies them, « Habillage » shows them). To add one: its id in `HarmonyId`, its row here, its name in the five languages
 * (`harmony.<id>` of `src/i18n/<language>/overlay.ts`). `project/harmony.test.ts` checks that it reads on every ground.
 */
export type HarmonyId = 'origine' | 'soir' | 'glacier' | 'lac' | 'alpage' | 'automne' | 'nuit' | 'sobre'

/** Every colour is '#RRGGBB'. */
export interface Harmony {
  id: HarmonyId
  /** the tracks, in the order of the list (then from the first again): no line colour is in two harmonies, `linesOf` finds the harmony by it. A near white one comes last: on snow only its edging shows */
  lines: readonly string[]
  /** the halo, one for every track: a pale tone that goes with each of `lines`; '' = the colour of the track */
  halo: string
  marker: string
  /** the overlay and the 3D labels; absent = the colours of the style */
  overlay?: {
    /** on `background` */
    accent: string
    /** the same accent, dark enough for the styles on a light panel, which take `text` as panel and `background` as text */
    accentOnLight: string
    /** light, since the styles without panel write it on the picture */
    text: string
    /** dark: the panel behind the text, and the disc of the marker's figure */
    background: string
  }
}

export const HARMONIES: readonly Harmony[] = [
  {
    id: 'origine',
    lines: ['#FF5A36', '#FFC53D', '#5BC0EB', '#FFFFFF', '#B79CFF', '#7AD9A0'],
    halo: '',
    marker: '#FFFFFF',
  },
  {
    id: 'soir',
    lines: ['#FF6F91', '#FFC75F', '#C79BFF', '#FF9A5A', '#7FD3E0', '#FFE9DC'],
    halo: '#FFB59E',
    marker: '#FFE3A3',
    overlay: { accent: '#FFAA6B', accentOnLight: '#A8431D', text: '#FFF3EA', background: '#2E1A2B' },
  },
  {
    id: 'glacier',
    lines: ['#3FC1F2', '#FFB870', '#8FA2FF', '#6FE3CF', '#E6A6C8', '#F4FAFD'],
    halo: '#C9EEFF',
    marker: '#FFB547',
    overlay: { accent: '#7FD4F7', accentOnLight: '#1A6690', text: '#EEF8FD', background: '#0F2636' },
  },
  {
    id: 'lac',
    lines: ['#2EDCC0', '#FFE08A', '#FF8E72', '#8CC8FF', '#C9A8F0', '#F3FFF9'],
    halo: '#B8FFF0',
    marker: '#FF7F5C',
    overlay: { accent: '#62E2CC', accentOnLight: '#0F6F63', text: '#EDFBF7', background: '#0C2C2E' },
  },
  {
    id: 'alpage',
    lines: ['#C2E84E', '#FF9F5A', '#6FD0F0', '#F07FA8', '#5FD98C', '#FFF6D2'],
    halo: '#EDFFB8',
    marker: '#FFF6D2',
    overlay: { accent: '#C8E66B', accentOnLight: '#4C6A17', text: '#F6F8EA', background: '#1A281B' },
  },
  {
    id: 'automne',
    lines: ['#FFAE1A', '#F2704A', '#A9C46C', '#D9A0B8', '#8DB8C9', '#FFF0D0'],
    halo: '#FFD98A',
    marker: '#FFF0D0',
    overlay: { accent: '#F5B04A', accentOnLight: '#8A4B0C', text: '#FCF2E3', background: '#2E1F16' },
  },
  {
    id: 'nuit',
    lines: ['#B08CFF', '#58E0EA', '#FF86C8', '#FFE16B', '#7CE3A1', '#EDE8FF'],
    halo: '#D9C8FF',
    marker: '#FFE16B',
    overlay: { accent: '#C0A6FF', accentOnLight: '#5B3FB5', text: '#F2EFFF', background: '#17142F' },
  },
  {
    id: 'sobre',
    lines: ['#F0705F', '#AEB6BB', '#E8C477', '#6FB3DE', '#CE9AB4', '#F7F7F5'],
    halo: '#FFFFFF',
    marker: '#FFFFFF',
    overlay: { accent: '#D5DADD', accentOnLight: '#4A5358', text: '#FFFFFF', background: '#1B1E20' },
  },
]

/** The line colours `color` belongs to, for a track that joins the others or is cut in stages: those of « Origine » for any other colour. */
export function linesOf(color: string | undefined): readonly string[] {
  return (HARMONIES.find((harmony) => harmony.lines.includes(color?.toUpperCase() ?? '')) ?? HARMONIES[0]).lines
}
