import type { Messages } from '../messages'

const messages: Messages['lens'] = {
  off: 'Off',
  'shutter.label': 'Sfocatura di movimento (otturatore)',
  'shutter.tip': 'I bordi dell’immagine sfilano nel senso del movimento, il centro resta nitido. L’esportazione è più lunga.',
  'bloom.label': 'Bagliore',
  'bloom.tip': 'Le zone chiare irradiano luce: sole, neve, riflessi sull’acqua.',
  'dof.label': 'Profondità di campo',
  'dof.tip': 'Nitido sul marcatore, sempre più sfocato davanti e dietro.',
  title: 'Effetti obiettivo',
  'flare.label': 'Riflesso dell’obiettivo',
  'flare.tip': 'Riflessi nell’obiettivo quando il sole è nell’immagine. Solo con l’atmosfera.',
  'bloomRadius.label': 'Raggio del bagliore',
}

export default messages
