import type { Messages } from '../messages'

const messages: Messages['news'] = {
  title: 'What’s new',
  badge: 'New',
  hint: 'What changed in OpenFlyover, version after version.',
  version: 'Version {version}',
  'v12.altitude.title': 'Elevation set on the terrain',
  'v12.altitude.text': 'A track recorded with a wrong elevation takes the terrain’s, with nothing to type. The tool is in Track, Track tools.',
  'v11.film.title': 'Your first film, on its own',
  'v11.film.text': 'Add a track and a 1 minute film starts by itself. Pick Short, Standard or Long, then Share it when the export is done.',
  'v11.ui.title': 'A clearer interface',
  'v11.ui.text': 'One word per notion, a search for any setting, the guided tour on demand. A failed export offers Retry.',
  'v11.draft.title': 'Quick draft',
  'v11.draft.text': 'One button renders the whole film in low quality, to check it fast. Your settings stay as they are.',
  'v11.files.title': 'Files that travel',
  'v11.files.text': 'Open a track from the file explorer in the desktop app. Move your presets from one device to another in a file.',
  'v11.colours.title': 'Colours of the map images',
  'v11.colours.text': 'Brightness, contrast, temperature and more for the aerial images, with finer sliders. The water is flat, the contour lines are gone.',
  'v10.film.title': 'Your outing as a 3D film',
  'v10.film.text':
    'Drop a GPX, FIT, IGC or KML track: OpenFlyover flies over it in 3D, on the real terrain and the open aerial photos of its country. Six camera styles, an opening, a closing, holds and 360° panoramas.',
  'v10.timeline.title': 'Real editing on the timeline',
  'v10.timeline.text':
    'Shots, holds, slowed-down sections, nights, texts, photos and videos are placed on the timeline. Every setting with a slider can change along the film with keyframes.',
  'v10.light.title': 'The light and weather of the day',
  'v10.light.text':
    'The sun is at the real time of the outing, with the shadows of the terrain. The weather of the day brings clouds and their shadows, and at night the sky fills with stars.',
  'v10.overlay.title': 'An overlay your way',
  'v10.overlay.text':
    'Titles, counters, profile, mini-map, OpenStreetMap landmarks and day cards are dragged and resized right on the preview, with alignment guides and the safe areas of each platform.',
  'v10.export.title': 'Export, no account needed',
  'v10.export.text':
    'MP4 or WebM video from 720p to 4K, in 16:9, 9:16, 1:1, 4:5 or 21:9, a still image or a poster to print. No account: your files stay on your device, in the browser as in the desktop app.',
}

export default messages
