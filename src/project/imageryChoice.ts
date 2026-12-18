import { CAMERA_PRESETS } from '../flyover/cameraSettings'
import { useAppStore } from '../state/store'
import { imageryGradingForSource } from '../terrain/imageryGradingShader'
import { getSettingsHistory } from './history'

/** The source with the 10 m photos: pretty from afar, so choosing it puts the camera in the « Satellite » view (and says so under the picker). */
const DISTANT_VIEW_SOURCE = 'eox-s2cloudless'

/**
 * The user picks an imagery source in the panel. The untouched colour sliders follow it (`imageryGradingForSource`). Choosing the satellite photos also applies the « Satellite » camera preset, in the
 * same undo step; leaving them leaves the camera as it is. Opening a project or undoing does not go through here.
 */
export function chooseImagerySource(id: string): void {
  const { setSetting, settings } = useAppStore.getState()
  const satellite = CAMERA_PRESETS.find((p) => p.id === 'satellite')
  getSettingsHistory().transaction(() => {
    setSetting('imagerySourceId', id)
    const grading = imageryGradingForSource(settings.imageryGrading, settings.imagerySourceId, id)
    if (grading !== settings.imageryGrading) setSetting('imageryGrading', grading)
    if (id === DISTANT_VIEW_SOURCE && satellite) setSetting('camera', satellite.camera)
  })
}
