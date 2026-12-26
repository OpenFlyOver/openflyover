/**
 * VillageLights — the lights of the villages at dusk and at night (`settings.nightLights`), rendered by AtmosphereLayer.
 * See docs/architecture/atmosphere.md "Lights at night".
 *
 * One `Points` for all the lights (villageLightPoints.ts), draped like the track (`engine.sampleHeight` × exaggeration). By day it
 * is neither draped nor drawn. Its colours are divided by the exposure like the markers', and everything is a function of
 * the frame alone: the export is deterministic.
 */
import { useCallback, useEffect, useMemo, useRef, type RefObject } from 'react'
import { useFrame } from '@react-three/fiber'
import { AdditiveBlending, BufferAttribute, BufferGeometry, PerspectiveCamera, Points, ShaderMaterial, Vector3 } from 'three'
import type { LocalFrame, TerrainEngine } from '../core/types'
import { drapesHeld, registerDrapeFlush } from '../export/store'
import { useLandmarkStore } from '../osm/store'
import { useAppStore } from '../state/store'
import { backdrop } from './filmView'
import { wakeScene } from './renderOnDemand'
import { useTerrainContext } from './terrainContext'
import { REDRAPE_DEBOUNCE_MS, REDRAPE_MAX_WAIT_MS } from './trackLineSet'
import { useDebouncedCallback } from './useDebouncedCallback'
import { onVillageGround, scatterVillageLights, type VillageLights as PlaceLights } from './villageLightPoints'

/** Height of a light above the relief (metres): a coarse level of detail does not bury it. */
const LIFT_M = 6

const vertexShader = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
// size and tone of the light (villageLightPoints.ts)
attribute vec2 light;
uniform float night;
// pixels of a metre at a metre, and pixels of the frame for one of a 1080p film
uniform float metrePx;
uniform float framePx;
varying vec3 vColor;

void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
  // a 16 m halo; far away it stays a dot of 2.4 pixels, fainter and fainter
  float px = 16.0 * light.x * metrePx / max(1.0, gl_Position.w);
  float leastPx = 2.4 * framePx;
  gl_PointSize = clamp(px, leastPx, 40.0 * framePx);
  // the lights come on one after the other
  float on = smoothstep(0.5 * light.y, 0.5 * light.y + 0.5, night);
  vColor = mix(vec3(1.0, 0.42, 0.12), vec3(1.0, 0.72, 0.38), light.y) * on * min(1.0, px / leastPx);
}
`

const fragmentShader = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform float gain;
varying vec3 vColor;

void main() {
  #include <logdepthbuf_fragment>
  float r = 2.0 * length(gl_PointCoord - 0.5);
  // a bright middle in a soft halo, nothing at the edge
  float glow = max(0.0, 1.0 - r);
  gl_FragColor = vec4(vColor * gain * (1.4 * glow * glow + 0.25 * glow), 1.0);
}
`

function createLights(count: number): Points<BufferGeometry, ShaderMaterial> {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(3 * count), 3))
  geometry.setAttribute('light', new BufferAttribute(new Float32Array(2 * count), 2))
  const material = new ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: { night: { value: 0 }, gain: { value: 1 }, metrePx: { value: 1 }, framePx: { value: 1 } },
    blending: AdditiveBlending,
    depthWrite: false,
    transparent: true,
  })
  const points = new Points(geometry, material)
  points.name = 'village-lights'
  points.visible = false
  // never picked: the track picker and the camera target the relief and the track
  points.raycast = () => {}
  return points
}

const _p = new Vector3()

/** Put the lights on the relief; those whose relief is not loaded yet are left out until it changes. */
function drapeLights(points: Points, places: readonly PlaceLights[], engine: TerrainEngine, frame: LocalFrame, exaggeration: number): void {
  const { position, light } = points.geometry.attributes
  let count = 0
  for (const place of places) {
    const middle = engine.sampleHeight(place.lon, place.lat)
    if (middle === undefined) continue
    for (const l of place.lights) {
      const ground = engine.sampleHeight(l.lon, l.lat)
      if (ground === undefined || !onVillageGround(l.offsetM, ground - middle)) continue
      frame.toLocal(l.lon, l.lat, ground * exaggeration + LIFT_M, _p)
      position.setXYZ(count, _p.x, _p.y, _p.z)
      light.setXY(count++, l.size, l.tone)
    }
  }
  position.needsUpdate = true
  light.needsUpdate = true
  points.geometry.setDrawRange(0, count)
  points.geometry.computeBoundingSphere()
}

/** `night`: how dark the scene is this frame (`nightFactor`), written by AtmosphereLayer before the frame callbacks run. */
export function VillageLights({ night }: { night: RefObject<number> }) {
  const { engine, frame } = useTerrainContext()
  const features = useLandmarkStore((s) => s.features)
  const exaggeration = useAppStore((s) => s.settings.exaggeration)
  const places = useMemo(() => scatterVillageLights(Object.values(features)), [features])
  const points = useMemo(() => createLights(places.reduce((n, p) => n + p.lights.length, 0)), [places])
  useEffect(
    () => () => {
      points.geometry.dispose()
      points.material.dispose()
    },
    [points],
  )

  // the lights are draped by the first frame that shows them after a change
  const stale = useRef(true)
  const markStale = useCallback(() => {
    stale.current = true
    wakeScene()
  }, [])
  useEffect(markStale, [markStale, points, engine, frame, exaggeration])
  const redrape = useDebouncedCallback(markStale, REDRAPE_DEBOUNCE_MS, REDRAPE_MAX_WAIT_MS, drapesHeld)
  useEffect(() => engine?.onChange(redrape), [engine, redrape])
  useEffect(
    () =>
      registerDrapeFlush(() => {
        const pending = redrape.isPending()
        redrape.flush()
        return pending && points.visible
      }),
    [redrape, points],
  )

  useFrame(({ camera, gl }) => {
    points.visible = places.length > 0 && night.current > 0
    // OpenStreetMap is credited while its places are lit, even with every label hidden
    if (useLandmarkStore.getState().lights !== points.visible) useLandmarkStore.setState({ lights: points.visible })
    if (!points.visible || !engine || !frame || !(camera instanceof PerspectiveCamera)) return
    if (stale.current) drapeLights(points, places, engine, frame, exaggeration)
    stale.current = false
    const height = gl.domElement.height
    const { uniforms } = points.material
    uniforms.night.value = night.current
    uniforms.gain.value = backdrop.light / gl.toneMappingExposure
    uniforms.metrePx.value = height / (2 * Math.tan((camera.fov * Math.PI) / 360))
    uniforms.framePx.value = height / 1080
  })
  useEffect(() => () => useLandmarkStore.setState({ lights: false }), [])

  return <primitive object={points} dispose={null} />
}
