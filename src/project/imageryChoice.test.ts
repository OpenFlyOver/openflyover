import { beforeEach, describe, expect, it } from 'vitest'
import { CAMERA_PRESETS, DEFAULT_CAMERA } from '../flyover/cameraSettings'
import { resetAppStore, useAppStore } from '../state/store'
import { DEFAULT_IMAGERY_GRADING, IGN_IMAGERY_GRADING } from '../terrain/imageryGradingShader'
import { applySettings } from './apply'
import { getSettingsHistory } from './history'
import { chooseImagerySource } from './imageryChoice'

const SATELLITE = CAMERA_PRESETS.find((p) => p.id === 'satellite')!.camera
const settings = () => useAppStore.getState().settings

describe('chooseImagerySource', () => {
  beforeEach(() => {
    resetAppStore()
    getSettingsHistory().clear()
  })

  it('choosing the satellite photos applies the « Satellite » camera, in one undo step', () => {
    chooseImagerySource('eox-s2cloudless')
    expect(settings().imagerySourceId).toBe('eox-s2cloudless')
    expect(settings().camera).toEqual(SATELLITE)
    getSettingsHistory().undo()
    expect(settings().imagerySourceId).toBe('ign-ortho')
    expect(settings().camera).toEqual(DEFAULT_CAMERA)
  })

  it('choosing another source leaves the camera as it is, also when leaving the satellite photos', () => {
    chooseImagerySource('eox-s2cloudless')
    chooseImagerySource('arcgis-world-imagery')
    expect(settings().imagerySourceId).toBe('arcgis-world-imagery')
    expect(settings().camera).toEqual(SATELLITE)
    chooseImagerySource('opentopomap')
    expect(settings().camera).toEqual(SATELLITE)
  })

  it('opening a project that uses the satellite photos keeps its camera', () => {
    applySettings({ ...settings(), imagerySourceId: 'eox-s2cloudless' })
    expect(settings().camera).toEqual(DEFAULT_CAMERA)
  })

  it('the untouched colour sliders follow the source, in the same undo step', () => {
    chooseImagerySource('arcgis-world-imagery')
    expect(settings().imageryGrading).toEqual(DEFAULT_IMAGERY_GRADING)
    chooseImagerySource('ign-ortho')
    expect(settings().imageryGrading).toEqual(IGN_IMAGERY_GRADING)
    getSettingsHistory().undo()
    expect(settings().imagerySourceId).toBe('arcgis-world-imagery')
    expect(settings().imageryGrading).toEqual(DEFAULT_IMAGERY_GRADING)
  })

  it('choosing the « Satellite » camera does not change the imagery', () => {
    useAppStore.getState().setSetting('camera', SATELLITE)
    expect(settings().imagerySourceId).toBe('ign-ortho')
  })
})
