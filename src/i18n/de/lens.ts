import type { Messages } from '../messages'

const messages: Messages['lens'] = {
  off: 'Aus',
  'shutter.label': 'Bewegungsunschärfe (Verschluss)',
  'shutter.tip': 'Die Bildränder ziehen in Bewegungsrichtung vorbei, die Mitte bleibt scharf. Der Export dauert länger.',
  'bloom.label': 'Leuchten',
  'bloom.tip': 'Helle Bereiche strahlen: Sonne, Schnee, Spiegelungen auf dem Wasser.',
  'dof.label': 'Tiefenschärfe',
  'dof.tip': 'Scharf auf dem Marker, davor und dahinter zunehmend unscharf.',
  title: 'Objektiveffekte',
  'flare.label': 'Linsenreflex',
  'flare.tip': 'Reflexe im Objektiv, wenn die Sonne im Bild ist. Nur mit Atmosphäre.',
  'bloomRadius.label': 'Leuchtradius',
}

export default messages
