import type { Messages } from '../messages'

const messages: Messages['lens'] = {
  off: 'No',
  'shutter.label': 'Desenfoque de movimiento (obturador)',
  'shutter.tip': 'Los bordes de la imagen se estiran en el sentido del movimiento, el centro queda nítido. La exportación es más larga.',
  'bloom.label': 'Halo luminoso',
  'bloom.tip': 'Las zonas claras irradian luz: sol, nieve, reflejos en el agua.',
  'dof.label': 'Profundidad de campo',
  'dof.tip': 'Nítido en el marcador, cada vez más borroso por delante y por detrás.',
  title: 'Efectos de objetivo',
  'flare.label': 'Destello de lente',
  'flare.tip': 'Reflejos en el objetivo cuando el sol aparece en la imagen. Solo con la atmósfera.',
  'bloomRadius.label': 'Radio del halo',
}

export default messages
