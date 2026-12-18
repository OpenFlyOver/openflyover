import type { Messages } from '../messages'

const messages: Messages['lens'] = {
  off: 'Off',
  'shutter.label': 'Motion blur (shutter)',
  'shutter.tip': 'The edges of the image streak in the direction of movement, the centre stays sharp. The export takes longer.',
  'bloom.label': 'Bloom',
  'bloom.tip': 'Bright areas glow: sun, snow, reflections on water.',
  'dof.label': 'Depth of field',
  'dof.tip': 'Sharp on the marker, increasingly blurred in front and behind.',
  title: 'Lens effects',
  'flare.label': 'Lens flare',
  'flare.tip': 'Reflections in the lens when the sun is in the frame. With the atmosphere only.',
  'bloomRadius.label': 'Bloom radius',
}

export default messages
