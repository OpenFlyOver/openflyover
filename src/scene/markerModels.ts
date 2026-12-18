/**
 * 3D models of the « figurine » markers (`MarkerSettings.model3d`): small figures built from three.js primitives, drawn
 * flat in one colour with a dark outline (a back-face shell, like a cel-shaded cartoon), no texture and no file. A model
 * stands on its track point, faces +Z (the marker turns it along the track); `pose` moves its limbs for a phase of the
 * walk or the pedalling (`figureStride`), with no memory between calls, so any frame of the film renders the same in
 * isolation. `hasMarkerModel` says which figures have a model; the others keep their pictogram.
 */
import { Matrix4, Mesh, MeshBasicMaterial, Vector3 } from 'three'
import type { BufferGeometry } from 'three'
import type { MarkerFigure } from './markerSettings'
import { MODEL_HEIGHT, UP, ball, begin, joint, rod, tyre } from './markerModelKit'
import type { MarkerModel } from './markerModelKit'
import { FIGURE_MODELS } from './markerFigureModels'
import { horseRider, kayaker, mountaineer, paraglider, skier, skiTourer, swimmer } from './markerGlbRiders'
import {
  bikepackingBike,
  createCarQuaternius,
  electricBike,
  mountainBike,
  roadBike,
  createHikerAdventurer,
  createMotorbikeCartoon,
  createPlaneLight,
  createRunnerAdventurer,
  createTrailRunnerAdventurerF,
} from './markerGlbFigures'

export { MODEL_HEIGHT, joint }
export type { MarkerModel }

const FORWARD = new Vector3(0, 0, 1)

/** A road or mountain bike, flat: the stand-in of the bike models while their file loads. */
export function createBicycle(options: { bags?: boolean; battery?: boolean; fat?: boolean } = {}): MarkerModel {
  const build = begin()
  const wheelRadius = 0.34
  const bottomBracket = new Vector3(0, 0.3, 0)
  const rearAxle = new Vector3(0, wheelRadius, -0.55)
  const frontAxle = new Vector3(0, wheelRadius, 0.56)
  const seat = new Vector3(0, 0.86, -0.17)
  const headLow = new Vector3(0, 0.62, 0.4)
  const headTop = new Vector3(0, 0.86, 0.43)
  const stem = new Vector3(0, 0.92, 0.45)

  for (const z of [rearAxle.z, frontAxle.z]) {
    tyre(build, wheelRadius - 0.03, options.fat ? 0.04 : 0.027).position.set(0, wheelRadius, z)
  }
  // a ball at each end hides the seam where two bars meet
  const frame = (radius: number, a: Vector3, b: Vector3) => {
    rod(build, radius).link(a, b)
    ball(build, radius, a)
    ball(build, radius, b)
  }
  frame(0.016, bottomBracket, seat)
  frame(0.016, seat, new Vector3(0, 0.8, 0.41))
  frame(0.018, bottomBracket, headLow)
  frame(0.018, headLow, headTop)
  frame(0.013, bottomBracket, rearAxle)
  frame(0.012, seat, rearAxle)
  frame(0.014, headTop, frontAxle)
  frame(0.014, new Vector3(-0.21, 0.93, 0.45), new Vector3(0.21, 0.93, 0.45))
  frame(0.014, headTop, stem)

  if (options.bags) {
    // bikepacking: a saddle bag and a roll on the handlebar
    ball(build, 0.1, new Vector3(0, 0.84, -0.5)).scale.set(0.95, 0.9, 1.9)
    ball(build, 0.075, new Vector3(0, 0.98, 0.5)).scale.set(2, 1, 1.1)
  }
  if (options.battery) ball(build, 0.06, new Vector3(0, 0.52, 0.2)).scale.set(0.9, 2.2, 0.9)

  return {
    root: build.root,
    pose: () => undefined,
    setColor(r, g, b) {
      build.fill.color.setRGB(r, g, b)
    },
  }
}

/** The figures that have a 3D model, and what builds it. */
const BUILDERS: Partial<Record<MarkerFigure, () => MarkerModel>> = {
  cycliste: () => roadBike(() => createBicycle()),
  vtt: () => mountainBike(() => createBicycle({ fat: true })),
  vae: () => electricBike(() => createBicycle({ battery: true })),
  bikepacking: () => bikepackingBike(() => createBicycle({ bags: true })),
  ...FIGURE_MODELS,
  // a glTF wing (credited in `modelCredits.json`), the flat figurine while it loads
  parapente: () => paraglider(FIGURE_MODELS.parapente!),
  randonneur: createHikerAdventurer,
  coureur: createRunnerAdventurer,
  traileur: createTrailRunnerAdventurerF,
  voiture: createCarQuaternius,
  moto: createMotorbikeCartoon,
  avion: createPlaneLight,
  skieur: () => skier(FIGURE_MODELS.skieur!),
  'ski-rando': () => skiTourer(FIGURE_MODELS['ski-rando']!),
  kayak: () => kayaker(FIGURE_MODELS.kayak!),
  nageur: () => swimmer(FIGURE_MODELS.nageur!),
  cavalier: () => horseRider(FIGURE_MODELS.cavalier!),
  alpiniste: () => mountaineer(FIGURE_MODELS.alpiniste!),
}

/** True when `figure` has a 3D model. */
export function hasMarkerModel(figure: MarkerFigure): boolean {
  return BUILDERS[figure] !== undefined
}

/** A new model of `figure`, null when it has none. */
export function createMarkerModel(figure: MarkerFigure): MarkerModel | null {
  return BUILDERS[figure]?.() ?? null
}

/** Release what a model holds on the graphics card. */
export function disposeMarkerModel(model: MarkerModel): void {
  const geometries = new Set<BufferGeometry>()
  model.root.traverse((node) => {
    if (node instanceof Mesh) geometries.add(node.geometry)
  })
  geometries.forEach((g) => g.dispose())
  const materials = new Set<MeshBasicMaterial>()
  model.root.traverse((node) => {
    if (node instanceof Mesh) materials.add(node.material as MeshBasicMaterial)
  })
  materials.forEach((m) => m.dispose())
}

const heading = new Matrix4()
const origin = new Vector3()
const backwards = new Vector3()

/**
 * Stand `model` at `position`, facing `ahead` (a world direction along the track, its slope tilting the model), scaled so
 * that it is `worldHeight` tall. Its up stays the scene's up: it never rolls over on a bend.
 */
export function standModel(model: MarkerModel, position: Vector3, ahead: Vector3, worldHeight: number): void {
  const { root } = model
  root.position.copy(position)
  // +Z of the model towards `ahead` (a lookAt matrix points -Z at its target: aim it the other way)
  backwards.copy(ahead).negate()
  if (backwards.lengthSq() < 1e-12) backwards.copy(FORWARD).negate()
  heading.lookAt(origin, backwards, UP)
  root.quaternion.setFromRotationMatrix(heading)
  root.scale.setScalar(worldHeight / MODEL_HEIGHT)
  root.updateMatrixWorld(true)
}
