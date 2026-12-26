/**
 * What « Début du film » adds to the scene: the title behind the mountains ('horizon') and the flat map over the photo
 * ('relief'). Loaded with the first film that uses one of them. The camera, the flattening of the relief and the clear sky
 * are in flyover/openingStyle.ts, read by the layers concerned.
 */
import { useEffect, useMemo, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  RedFormat,
  ShaderMaterial,
  SRGBColorSpace,
  Texture,
} from 'three'
import { TAN_HALF_FOV, photoShare, showsHorizon, showsMap, titleUp, type HorizonPlan } from '../flyover/openingStyle'
import { loadOverlayFonts } from '../overlay/assets'
import { widgetOverrides } from '../overlay/settings'
import { resolveOverlayTheme } from '../overlay/themes'
import { isExportBusy, useExportStore } from '../export/store'
import { VIDEO_ASPECTS } from '../export/schedule'
import { useAppStore } from '../state/store'
import { TITLE_WIDTH, isPortrait, prepareOpening, releaseMap, titleLines } from './openingPlan'
import { SPREAD_GRID, chosenOpening, useOpeningStore, type MapSheet } from './openingStore'
import { sceneOpening } from './filmView'
import { litColor } from './markerSprite'
import { wakeScene } from './renderOnDemand'
import { useFilmClock, useFilmTrack } from './usePacing'

export default function OpeningScene() {
  const chosen = useAppStore(chosenOpening)
  const track = useFilmTrack()
  // what the plan depends on: made again when one of them changes (`prepareOpening` compares them more finely)
  const { camera, exaggeration, terrainSourceId, trackStyle, video } = useAppStore((s) => s.settings)
  const exporting = useExportStore((s) => isExportBusy(s.phase))
  useEffect(() => {
    // an export asks for its own (`openingReady`)
    if (chosen === 'carte' || exporting) return
    const { x, y } = VIDEO_ASPECTS.find((a) => a.id === video.aspect) ?? VIDEO_ASPECTS[0]
    void prepareOpening(chosen, x / y).then(() => wakeScene())
  }, [chosen, exporting, track, camera, exaggeration, terrainSourceId, trackStyle.smoothingM, video.aspect])
  useEffect(() => (chosen === 'relief' ? releaseMap : undefined), [chosen])

  const horizon = useOpeningStore((s) => s.horizon.plan)
  const relief = useOpeningStore((s) => s.relief.plan)
  return (
    <>
      {chosen === 'horizon' && horizon && <HorizonTitle plan={horizon} />}
      {chosen === 'relief' && relief && <OpeningMap sheet={relief.sheet} />}
    </>
  )
}

// ---------------------------------------------------------------------------
// The title
// ---------------------------------------------------------------------------

/** Tallest a line may be (share of the frame height, landscape then portrait). */
const LINE_HEIGHT = [0.15, 0.075] as const
/** Thinner letters are lost in the sky. */
const MIN_WEIGHT = 600
/**
 * The letters are laid out at this size and enlarged to FONT_PX: a font with optical sizes has hairlines at display sizes,
 * lost in the sky.
 */
const DESIGN_PX = 24
const FONT_PX = 300
/** Room around the letters for their halo (pixels). */
const PAD_PX = 150
/** Room between the crest and the foot of the letters (share of the frame height). */
const FOOT_GAP = 0.012

interface TitlePicture {
  texture: CanvasTexture
  widthPx: number
  heightPx: number
  /** width of the longest line, without the room around it */
  textWidthPx: number
}

/** The title on a transparent picture: white letters on a soft dark halo that keeps them legible against a bright sky. `maxWidth`: in heights of a line. */
function drawTitle(text: string, font: string, trackingEm: number, maxWidth: number): TitlePicture {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  const zoom = FONT_PX / DESIGN_PX
  const setFont = () => {
    ctx.font = font
    ctx.letterSpacing = `${trackingEm * DESIGN_PX}px`
    ctx.textAlign = 'center'
  }
  setFont()
  const measure = (line: string) => ctx.measureText(line).width
  const lines = titleLines(text, maxWidth * DESIGN_PX, measure)
  const textWidthPx = Math.max(...lines.map(measure)) * zoom
  const lineHeight = FONT_PX * 1.06
  const ascent = FONT_PX * 0.8
  // setting the size of a canvas clears its state: the font is set again
  canvas.width = Math.ceil(textWidthPx + 2 * PAD_PX)
  canvas.height = Math.ceil((lines.length - 1) * lineHeight + ascent + FONT_PX * 0.22 + 2 * PAD_PX)
  setFont()
  ctx.scale(zoom, zoom)
  // the spacing after the last letter counts in the width: half of it back
  const x = (canvas.width / zoom + trackingEm * DESIGN_PX) / 2
  const write = () => lines.forEach((line, i) => ctx.fillText(line, x, (PAD_PX + ascent + i * lineHeight) / zoom))
  ctx.filter = `blur(${FONT_PX * 0.16}px)`
  ctx.fillStyle = 'rgba(12, 24, 40, 0.35)'
  write()
  write()
  ctx.filter = 'none'
  ctx.fillStyle = '#fff'
  write()
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.minFilter = LinearMipmapLinearFilter
  texture.anisotropy = 8
  return { texture, widthPx: canvas.width, heightPx: canvas.height, textWidthPx }
}

/** The title of the film standing behind the crest: the relief hides it through the depth of the scene. */
function HorizonTitle({ plan }: { plan: HorizonPlan }) {
  const clock = useFilmClock()
  const name = useFilmTrack()?.name ?? ''
  const overlay = useAppStore((s) => s.settings.overlay)
  const { title, style } = overlay
  // the card's own colours and fonts over those of the overlay, as on the title card
  const overrides = widgetOverrides(overlay, 'title')
  const [fontsReady, setFontsReady] = useState(false)
  useEffect(() => {
    let mounted = true
    void loadOverlayFonts().then(() => mounted && setFontsReady(true))
    return () => {
      mounted = false
    }
  }, [])

  const text = title.title.trim() || name
  const portrait = isPortrait(plan.aspect)
  const frameH = 2 * plan.distanceM * TAN_HALF_FOV
  const maxWidthM = frameH * plan.aspect * TITLE_WIDTH[portrait]
  const lineM = frameH * LINE_HEIGHT[portrait]
  const picture = useMemo(() => {
    if (!fontsReady || !text) return null
    const theme = resolveOverlayTheme(style, overrides)
    const font = `${Math.max(theme.titleWeight, MIN_WEIGHT)} ${DESIGN_PX}px ${theme.titleFamily}`
    return drawTitle(theme.titleUppercase ? text.toUpperCase() : text, font, theme.titleTracking ?? (theme.titleUppercase ? 0.02 : 0), maxWidthM / lineM)
  }, [fontsReady, text, style, overrides, maxWidthM, lineM])

  const mesh = useMemo(() => {
    const letters = new Mesh(new PlaneGeometry(), new MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false }))
    letters.name = 'horizon-title'
    letters.renderOrder = 1
    // the depth of the letters alone, after them: the haze is measured to them, their halo keeps soft edges
    const depth = new Mesh(letters.geometry, new MeshBasicMaterial({ transparent: true, alphaTest: 0.6, colorWrite: false }))
    depth.renderOrder = 1.1
    letters.add(depth)
    // never picked: a click goes to the relief and the track
    letters.raycast = depth.raycast = () => {}
    return { letters, depth }
  }, [])
  useEffect(
    () => () => {
      mesh.letters.geometry.dispose()
      mesh.letters.material.dispose()
      mesh.depth.material.dispose()
    },
    [mesh],
  )
  useEffect(() => {
    if (!picture) return
    for (const { material } of [mesh.letters, mesh.depth]) {
      // a material compiled without a picture is compiled again with one
      if (!material.map) material.needsUpdate = true
      material.map = picture.texture
    }
    wakeScene()
    return () => picture.texture.dispose()
  }, [mesh, picture])

  useFrame(({ gl }) => {
    const { playback } = useAppStore.getState()
    const timeS = playback.timeS ?? clock.timeAtProgress(playback.progress)
    const { letters } = mesh
    const up = showsHorizon(sceneOpening(clock), timeS) ? titleUp(timeS, clock.openingS) : 0
    letters.visible = picture !== null && up > 0
    if (!picture || !letters.visible) return
    // unlit: the colours are divided by the exposure, like the marker's
    litColor('#FFFFFF', 1 / gl.toneMappingExposure, letters.material.color)
    const perPx = Math.min(maxWidthM / picture.textWidthPx, lineM / FONT_PX)
    const heightM = picture.heightPx * perPx
    letters.scale.set(picture.widthPx * perPx, heightM, 1)
    // the foot of the letters just over the crest once up; all of it, halo included, under the lowest crest before and after
    const footM = FOOT_GAP * frameH - (heightM + plan.dipM) * (1 - up)
    letters.position.set(plan.crest.x, plan.crest.y + footM + heightM / 2 - PAD_PX * perPx, plan.crest.z)
    letters.rotation.y = -plan.headingRad
  })

  return <primitive object={mesh.letters} dispose={null} />
}

// ---------------------------------------------------------------------------
// The map
// ---------------------------------------------------------------------------

// the depth of the scene is logarithmic: a shader of its own writes it through the chunks of three.js
const vertexShader = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}`
const fragmentShader = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform sampler2D map;
uniform sampler2D spread;
uniform float photo;
uniform vec3 light;
varying vec2 vUv;
void main() {
  #include <logdepthbuf_fragment>
  vec4 texel = texture2D(map, vUv);
  // the photo spreads from the track: the map is gone where the distance to the track is under the front
  float front = photo * 1.35;
  float kept = photo <= 0.0 ? 1.0 : smoothstep(front - 0.3, front, texture2D(spread, vUv).r + 0.0001);
  gl_FragColor = vec4(texel.rgb * light, texel.a * kept);
  #include <colorspace_fragment>
}`

function createMapMesh(sheet: MapSheet) {
  const { west, north, east, south, y } = sheet
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array([west, y, north, east, y, north, east, y, south, west, y, south]), 3))
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2))
  geometry.setIndex([0, 2, 1, 0, 3, 2])
  const map = new Texture(sheet.picture)
  map.colorSpace = SRGBColorSpace
  map.flipY = false
  map.anisotropy = 8
  map.needsUpdate = true
  const spread = new DataTexture(sheet.spread, SPREAD_GRID, SPREAD_GRID, RedFormat)
  spread.magFilter = spread.minFilter = LinearFilter
  spread.unpackAlignment = 1
  spread.needsUpdate = true
  const uniforms = { map: { value: map }, spread: { value: spread }, photo: { value: 0 }, light: { value: new Color() } }
  const material = new ShaderMaterial({ vertexShader, fragmentShader, uniforms, transparent: true, depthWrite: false })
  const mesh = new Mesh(geometry, material)
  mesh.name = 'opening-map'
  // after the water and the boundaries; the line of the track, higher, stays over it (FLAT_LIFT_M)
  mesh.renderOrder = 0.7
  mesh.raycast = () => {}
  const dispose = () => {
    for (const resource of [geometry, material, map, spread]) resource.dispose()
  }
  return { mesh, uniforms, dispose }
}

/** The map of the place over the photo, until the photo has spread from the track. */
function OpeningMap({ sheet }: { sheet: MapSheet }) {
  const clock = useFilmClock()
  const gl = useThree((s) => s.gl)
  const map = useMemo(() => createMapMesh(sheet), [sheet])
  useEffect(() => {
    // sent to the graphics card now rather than in the first frame of the film
    gl.initTexture?.(map.uniforms.map.value)
    wakeScene()
    return map.dispose
  }, [gl, map])
  useFrame(({ gl }) => {
    const { playback } = useAppStore.getState()
    const timeS = playback.timeS ?? clock.timeAtProgress(playback.progress)
    const photo = showsMap(sceneOpening(clock), timeS) ? photoShare(timeS, clock.openingS) : 1
    map.mesh.visible = photo < 1
    map.uniforms.photo.value = photo
    // display-referred: the colours of the map reach the screen as they are, whatever the exposure
    litColor('#FFFFFF', 1 / gl.toneMappingExposure, map.uniforms.light.value)
  })
  return <primitive object={map.mesh} dispose={null} />
}
