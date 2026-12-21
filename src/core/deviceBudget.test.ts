import { describe, expect, it } from 'vitest'
import { DEFAULT_VIDEO_SETTINGS, exportDeviceNote, exportLodHeight, exportResolutionNote, videoSize } from '../export/schedule'
import { CLOUD_SETTLE_FRAMES } from '../scene/renderOnDemand'
import { DEFAULT_TUNING } from '../terrain/engine'
import { DEFAULT_CLOUDS } from '../weather/sceneClouds'
import { DESKTOP_BUDGET, budgetFor, canvasAntialias, desktopTextureBudget, deviceBudget, readDeviceTraits } from './deviceBudget'

const scope = (coarse: boolean, width: number, height: number, deviceMemory?: number) => ({
  matchMedia: (query: string) => ({ matches: coarse && query === '(pointer: coarse)' }),
  screen: { width, height },
  navigator: { deviceMemory },
})

describe('budgetFor', () => {
  it('keeps the values a computer always had', () => {
    expect(budgetFor({ coarsePointer: false, shortSidePx: 1080 })).toEqual({
      kind: 'desktop',
      maxPixelRatio: 2,
      movingPixelRatio: 2,
      tileBitmaps: 600,
      heightGrids: 400,
      maxImageryZoomOffset: 2,
      cloudSettleFrames: 32,
      cloudResolutionScale: 1,
      exportCloudResolutionScale: 0.75,
      exportCloudShadowEvery: 1,
      seaRender: 'volume',
      maxExportShortSide: 2160,
      maxLodHeightPx: Infinity,
      maxVideoBitrate: Infinity,
      memoryWarnBytes: 1.5e9,
      maxResidentTiles: Infinity,
      tileTextureBytes: 1e9,
      maxTileLoads: 24,
      exportTileKeepFrames: 12,
      exportPrefetchAhead: [5, 10, 15, 20, 30, 40],
      shadowMapSize: 4096,
      maxTrees: 250_000,
      anisotropy: 16,
      mobileNetwork: false,
    })
    // a laptop with little memory is still a computer, with a smaller budget for the tile textures only
    expect(budgetFor({ coarsePointer: false, shortSidePx: 768, memoryGb: 2 })).toEqual({ ...DESKTOP_BUDGET, tileTextureBytes: 400e6 })
  })

  it('lowers the limits of a phone', () => {
    expect(budgetFor({ coarsePointer: true, shortSidePx: 393, memoryGb: 8 })).toEqual({
      kind: 'phone',
      maxPixelRatio: 2,
      movingPixelRatio: 1.5,
      tileBitmaps: 200,
      heightGrids: 160,
      maxImageryZoomOffset: 1,
      cloudSettleFrames: 16,
      cloudResolutionScale: 0.5,
      exportCloudResolutionScale: 0.75,
      exportCloudShadowEvery: 4,
      seaRender: 'surface',
      maxExportShortSide: 1080,
      maxLodHeightPx: 720,
      maxVideoBitrate: 8e6,
      memoryWarnBytes: 250e6,
      maxResidentTiles: 120,
      tileTextureBytes: Infinity,
      maxTileLoads: 6,
      exportTileKeepFrames: 6,
      exportPrefetchAhead: [5, 10, 20],
      shadowMapSize: 2048,
      maxTrees: 60_000,
      anisotropy: 4,
      mobileNetwork: true,
    })
  })

  it('a tablet exports up to 1440p', () => {
    expect(budgetFor({ coarsePointer: true, shortSidePx: 820 })).toMatchObject({
      kind: 'tablet',
      exportCloudResolutionScale: 0.75,
      exportCloudShadowEvery: 1,
      maxExportShortSide: 1440,
      tileBitmaps: 200,
      maxResidentTiles: 160,
      maxTileLoads: 12,
      mobileNetwork: false,
    })
  })

  it('lower still with 2 GB or less (Chrome tells, Safari does not)', () => {
    expect(budgetFor({ coarsePointer: true, shortSidePx: 360, memoryGb: 2 })).toMatchObject({
      maxPixelRatio: 1.5,
      movingPixelRatio: 1,
      tileBitmaps: 120,
      heightGrids: 100,
      shadowMapSize: 1024,
      maxTrees: 30_000,
      anisotropy: 4,
      maxResidentTiles: 90,
    })
  })

  it('a touch device draws a smaller shadow map, a computer keeps 4096', () => {
    expect(budgetFor({ coarsePointer: true, shortSidePx: 820 }).shadowMapSize).toBe(2048)
    expect(budgetFor({ coarsePointer: false, shortSidePx: 1080 }).shadowMapSize).toBe(4096)
  })
})

describe('canvasAntialias', () => {
  it('only a phone or tablet with the atmosphere (composer + SMAA) goes without MSAA', () => {
    const phone = budgetFor({ coarsePointer: true, shortSidePx: 393 })
    expect(canvasAntialias(phone, true)).toBe(false)
    expect(canvasAntialias(phone, false)).toBe(true)
    expect(canvasAntialias(budgetFor({ coarsePointer: true, shortSidePx: 820 }), true)).toBe(false)
    expect(canvasAntialias(DESKTOP_BUDGET, true)).toBe(true)
    expect(canvasAntialias(DESKTOP_BUDGET, false)).toBe(true)
  })
})

describe('readDeviceTraits', () => {
  it('reads the pointer, the screen and the memory', () => {
    expect(readDeviceTraits(scope(true, 390, 844, 4))).toEqual({ coarsePointer: true, shortSidePx: 390, memoryGb: 4 })
    expect(budgetFor(readDeviceTraits(scope(true, 1024, 1366))).kind).toBe('tablet')
    expect(budgetFor(readDeviceTraits(scope(false, 1920, 1080))).kind).toBe('desktop')
  })

  it('a scope without a screen is a computer', () => {
    expect(budgetFor(readDeviceTraits({})).kind).toBe('desktop')
  })
})

describe('where the limits live (computer)', () => {
  it('unchanged on a computer', () => {
    expect(deviceBudget().kind).toBe('desktop')
    expect(DEFAULT_TUNING.heightCacheEntries).toBe(400)
    expect(DEFAULT_TUNING.maxResidentTiles).toBe(Infinity)
    expect(DEFAULT_TUNING.maxConcurrentLoads).toBe(24)
    expect(CLOUD_SETTLE_FRAMES).toBe(32)
    expect(DEFAULT_CLOUDS.seaRender).toBe('volume')
    expect(videoSize('16:9', '4k')).toEqual({ width: 3840, height: 2160 })
    expect(exportResolutionNote('4k')).toBeNull()
    expect(exportLodHeight(1920)).toBe(1920)
    expect(deviceBudget().shadowMapSize).toBe(4096)
    expect(DEFAULT_VIDEO_SETTINGS.resolution).toBe('1080p')
  })

  it('only a phone picks its export tiles for a lower view', () => {
    expect(exportLodHeight(1920, budgetFor({ coarsePointer: true, shortSidePx: 393 }).maxLodHeightPx)).toBe(720)
    expect(exportLodHeight(540, budgetFor({ coarsePointer: true, shortSidePx: 393 }).maxLodHeightPx)).toBe(540)
    expect(exportLodHeight(1920, budgetFor({ coarsePointer: true, shortSidePx: 820 }).maxLodHeightPx)).toBe(1920)
    expect(exportLodHeight(2160, DESKTOP_BUDGET.maxLodHeightPx)).toBe(2160)
  })

  it('a phone renders 4K and 1440p at 1080p, and says so', () => {
    expect(videoSize('16:9', '4k', 1080)).toEqual({ width: 1920, height: 1080 })
    expect(videoSize('9:16', '1440p', 1080)).toEqual({ width: 1080, height: 1920 })
    expect(videoSize('16:9', '720p', 1080)).toEqual({ width: 1280, height: 720 })
    expect(exportResolutionNote('4k', 1080)).toMatch(/limité à 1080p/)
    expect(exportResolutionNote('1080p', 1080)).toBeNull()
  })

  it('a phone or tablet says its video saves memory; a computer says nothing', () => {
    expect(exportDeviceNote('desktop')).toBeNull()
    expect(exportDeviceNote('phone')).toMatch(/économise la mémoire/)
    expect(exportDeviceNote('tablet')).toBe(exportDeviceNote('phone'))
  })

  it('gives a computer with less memory a smaller tile texture budget', () => {
    expect(desktopTextureBudget(undefined)).toBe(1e9)
    expect(desktopTextureBudget(8)).toBe(1e9)
    expect(desktopTextureBudget(6)).toBe(600e6)
    expect(desktopTextureBudget(4)).toBe(400e6)
    expect(desktopTextureBudget(2)).toBe(400e6)
    expect(budgetFor({ coarsePointer: false, shortSidePx: 1080, memoryGb: 4 }).tileTextureBytes).toBe(400e6)
  })
})
