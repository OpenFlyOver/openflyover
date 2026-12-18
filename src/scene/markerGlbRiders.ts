/**
 * Figurines of a rider on a vehicle (`markerGlbFigures.ts` for the vehicle alone): the vehicle is a glTF file, the rider the
 * « Adventurer » character (Quaternius, CC0) posed bone by bone on its saddle and handlebar, its legs following the
 * pedals with the phase. The flat figure stands in until both files are there, and if one never comes.
 */
import { AnimationMixer, BoxGeometry, Box3, CylinderGeometry, Group, Matrix4, Mesh, MeshBasicMaterial, SphereGeometry, Vector3 } from 'three'
import type { BufferGeometry } from 'three'
import type { Material, Object3D, SkinnedMesh } from 'three'
import type { Color, Texture } from 'three'
import { createVehicle } from './markerGlbFigures'
import type { Vehicle, VehicleSpec } from './markerGlbFigures'
import { createBoneAimer, createPainter, loadFile, outlineRigid, outlineSkinned, pending, shrinkFeet } from './markerGlbKit'
import { joint, MODEL_HEIGHT } from './markerModelKit'
import { createWing, LINE_ROWS, LINE_STATIONS, lines, WING_COLORS, wingPoint } from './markerParaglider'
import type { MarkerModel } from './markerModelKit'
import { wakeScene } from './renderOnDemand'

type Source = Material & { color: Color; name: string; map?: Texture | null }

/** Bones the rider is posed with: from the pelvis to the head, each leg and each arm. */
const CHAINS = [
  ['Hips', 'Abdomen'],
  ['Abdomen', 'Torso'],
  ['Torso', 'Chest'],
  ['Chest', 'Neck'],
  ['Neck', 'Head'],
  ['UpperLegL', 'LowerLegL'],
  ['UpperLegR', 'LowerLegR'],
  ['UpperArmL', 'LowerArmL'],
  ['UpperArmR', 'LowerArmR'],
  ['LowerArmL', 'WristL'],
  ['LowerArmR', 'WristR'],
] as const
const ENDS = [
  ['LowerLegL', 'UpperLegL'],
  ['LowerLegR', 'UpperLegR'],
] as const
/** What a figure's pose function can set: where each hand and each ankle goes, and how the trunk leans. */
export interface Rig {
  /** the pelvis goes to `point` (the units of the figure) */
  seat(point: Vector3): void
  /** the trunk leans forward by `degrees` from the vertical, a little more curved at the shoulders */
  spine(degrees: number): void
  /** the neck looks along `direction` */
  neck(direction: Vector3): void
  /** the arm on `side` ('L' is the character's left, +X) reaches `hand`, the elbow pushed towards `bend` */
  arm(side: 'L' | 'R', hand: Vector3, bend: Vector3): void
  /** where the head is (the base of the skull), in the units of the figure */
  head(out: Vector3): Vector3
  /** the leg on `side` reaches `ankle`, the knee pushed towards `bend`; the foot goes with the ankle */
  leg(side: 'L' | 'R', ankle: Vector3, bend: Vector3): void
}

/** Parts added in code to a figure, coloured and outlined like the rest, that move with the pose. */
export interface Parts {
  /** a box of `size`, centred on its origin, in the colour of the material `name` */
  box(name: string, color: string, size: [number, number, number]): Mesh
  /** a ball of `radius`, centred on its origin */
  ball(name: string, color: string, radius: number): Mesh
  /** a mesh of its own geometry, centred on the origin of the figure; with vertex colours (shading baked in) when the geometry has them */
  mesh(name: string, color: string, geometry: BufferGeometry, outline?: boolean): Mesh
  /** a thin cylinder that `link` stretches from one point to another */
  rod(name: string, color: string, radius: number): { mesh: Mesh; link(from: Vector3, to: Vector3): void }
}

/** The animal of a figure: where a bone of it is (the units of the figure), once its pose is set. */
export interface Animal {
  at(bone: string, out: Vector3): Vector3
}

export interface FigureSpec {
  /** material of the model whose colour the user chooses (`MarkerModel.setAccent`) */
  accent?: string
  /** the flat figure that stands in while the files load, and if one never does */
  stand: () => MarkerModel
  /** material in the colour of the track (the hull, the skis); the rider's jacket is a darker shade of it */
  main: string
  /** a glTF vehicle under the rider, if any */
  vehicle?: Omit<VehicleSpec, 'stand'>
  /** meshes of the character left out, by the name of their group (the bags are on the bike) */
  hide?: string[]
  /** a rigged animal under the rider (a horse), animated by a clip of its file: one cycle of it is one turn of the phase */
  animal?: { file: string; clip: string; length: number }
  /** once everything is loaded: the pose of each frame, from the phase */
  setup(context: { rig: Rig; vehicle: Vehicle | null; animal: Animal | null; parts: Parts }): (phase: number) => void
}

const AXIS_Y = new Vector3(0, 1, 0)

/** A rider, the « Adventurer » (Quaternius, CC0), posed bone by bone, on a vehicle or with props. */
export function createFigure({ stand: standIn, main, accent, vehicle: vehicleSpec, hide = [], animal: animalSpec, setup }: FigureSpec): MarkerModel {
  const stand = standIn()
  const root = new Group()
  root.add(stand.root)
  // the vehicle shows nothing of its own while it loads: the flat figure, rider included, does
  const noStand = (): MarkerModel => ({ root: new Group(), pose: () => undefined, setColor: () => undefined })
  const vehicle: Vehicle | null = vehicleSpec ? createVehicle({ ...vehicleSpec, stand: noStand }) : null
  if (vehicle) {
    vehicle.root.visible = false
    root.add(vehicle.root)
  }
  const painter = createPainter({ main, shade: 'Green', light: 'LightGreen' })
  let posture: ((phase: number) => void) | null = null
  let animate: ((phase: number) => void) | null = null

  const loaded = Promise.all([
    loadFile('models/adventurer.glb'),
    import('three/addons/utils/SkeletonUtils.js'),
    vehicle?.loaded,
    animalSpec ? loadFile(animalSpec.file) : undefined,
  ]).then(([{ scene }, { clone }, , animalFile]) => {
    let animal: Animal | null = null
    if (animalSpec && animalFile) {
      const beast = clone(animalFile.scene) as Group
      const frame = new Group()
      frame.add(beast)
      beast.updateMatrixWorld(true)
      const box = new Box3().setFromObject(beast, true)
      const size = box.getSize(new Vector3())
      const scale = animalSpec.length / Math.max(size.x, size.z)
      frame.scale.setScalar(scale)
      frame.position.set(-((box.min.x + box.max.x) / 2) * scale, -box.min.y * scale, -((box.min.z + box.max.z) / 2) * scale)
      root.add(frame)
      const beastSkinned: SkinnedMesh[] = []
      beast.traverse((node: Object3D) => {
        if (!(node as SkinnedMesh).isMesh) return
        const mesh = node as SkinnedMesh
        mesh.material = painter.flat(mesh.material as Source)
        mesh.frustumCulled = false
        if (mesh.isSkinnedMesh) beastSkinned.push(mesh)
      })
      root.updateMatrixWorld(true)
      outlineSkinned(root, beastSkinned, painter)
      const clip = animalFile.animations.find((a) => a.name.endsWith(`|${animalSpec.clip}`) || a.name === animalSpec.clip)
      if (!clip) throw new Error(`no « ${animalSpec.clip} » animation in ${animalSpec.file}`)
      const mixer = new AnimationMixer(beast)
      const action = mixer.clipAction(clip)
      action.play()
      const bone = new Matrix4()
      animate = (phase) => {
        action.time = ((((phase / (2 * Math.PI)) % 1) + 1) % 1) * clip.duration
        mixer.update(0)
      }
      animal = {
        at(name, out) {
          let found: Object3D | undefined
          beast.traverse((o) => {
            if (o.name === name) found = o
          })
          return out.copy(found!.getWorldPosition(out)).applyMatrix4(bone.copy(root.matrixWorld).invert())
        },
      }
    }
    const man = clone(scene) as Group
    shrinkFeet(man)
    const holder = new Group()
    holder.add(man)
    man.updateMatrixWorld(true)
    holder.scale.setScalar(MODEL_HEIGHT / new Box3().setFromObject(man, true).getSize(new Vector3()).y)
    root.add(holder)
    root.updateMatrixWorld(true)
    const aimer = createBoneAimer(man, CHAINS, ENDS)
    const skinned: SkinnedMesh[] = []
    man.traverse((node: Object3D) => {
      if (!(node as SkinnedMesh).isMesh) return
      const mesh = node as SkinnedMesh
      mesh.material = painter.flat(mesh.material as Source)
      mesh.frustumCulled = false
      if (hide.includes(mesh.parent?.name ?? '')) mesh.visible = false
      if (mesh.isSkinnedMesh) skinned.push(mesh)
    })
    outlineSkinned(root, skinned, painter)

    // measured at rest, in the units of the root
    const inverse = new Matrix4()
    const world = new Vector3()
    const dir = new Vector3()
    const local = (name: string, out: Vector3) => out.copy(aimer.position(name)).applyMatrix4(inverse)
    inverse.copy(root.matrixWorld).invert()
    const reach = (a: string, b: string) => local(a, new Vector3()).distanceTo(local(b, new Vector3()))
    const lengths = {
      upperLeg: reach('UpperLegL', 'LowerLegL'),
      lowerLeg: reach('LowerLegL', 'FootL'),
      upperArm: reach('UpperArmL', 'LowerArmL'),
      lowerArm: reach('LowerArmL', 'WristL') + 0.05,
    }
    const aim = (name: string, direction: Vector3) => aimer.aim(name, dir.copy(direction).transformDirection(root.matrixWorld))
    const up = new Vector3()
    const hip = new Vector3()
    const knee = new Vector3()
    const shoulder = new Vector3()
    const elbow = new Vector3()
    const rig: Rig = {
      seat(point) {
        root.updateWorldMatrix(true, true)
        inverse.copy(root.matrixWorld).invert()
        holder.position.add(up.copy(point).sub(local('Hips', world)))
        holder.updateMatrixWorld(true)
      },
      spine(degrees) {
        const lean = (deg: number) => up.set(0, Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180))
        aim('Hips', lean(degrees + 8))
        aim('Abdomen', lean(degrees + 3))
        aim('Torso', lean(degrees - 2))
        aim('Chest', lean(degrees - 6))
      },
      neck: (direction) => aim('Neck', direction),
      head: (out) => local('Head', out),
      arm(side, hand, bend) {
        local(`UpperArm${side}`, shoulder)
        joint(shoulder, hand, lengths.upperArm, lengths.lowerArm, bend, elbow)
        aim(`UpperArm${side}`, up.copy(elbow).sub(shoulder))
        aim(`LowerArm${side}`, up.copy(hand).sub(elbow))
      },
      leg(side, ankle, bend) {
        local(`UpperLeg${side}`, hip)
        joint(hip, ankle, lengths.upperLeg, lengths.lowerLeg, bend, knee)
        aim(`UpperLeg${side}`, up.copy(knee).sub(hip))
        aim(`LowerLeg${side}`, up.copy(ankle).sub(knee))
        // the foot goes with the ankle (its own bone, not a child of the shin)
        const foot = aimer.bone(`Foot${side}`)
        foot.parent!.updateWorldMatrix(true, false)
        foot.position.copy(foot.parent!.worldToLocal(world.copy(ankle).applyMatrix4(root.matrixWorld)))
        foot.updateWorldMatrix(false, true)
      },
    }
    const parts: Parts = {
      box(name, color, size) {
        const mesh = new Mesh(new BoxGeometry(...size), new MeshBasicMaterial({ color, name }))
        mesh.material = painter.flat(mesh.material as Source)
        root.add(mesh)
        outlineRigid(root, [mesh], painter)
        return mesh
      },
      mesh(name, color, geometry, outline = true) {
        const mesh = new Mesh(geometry, new MeshBasicMaterial({ color, name }))
        mesh.material = painter.flat(mesh.material as Source)
        if (geometry.hasAttribute('color')) (mesh.material as MeshBasicMaterial).vertexColors = true
        root.add(mesh)
        if (outline) outlineRigid(root, [mesh], painter)
        return mesh
      },
      ball(name, color, radius) {
        const mesh = new Mesh(new SphereGeometry(radius, 16, 12), new MeshBasicMaterial({ color, name }))
        mesh.material = painter.flat(mesh.material as Source)
        root.add(mesh)
        outlineRigid(root, [mesh], painter)
        return mesh
      },
      rod(name, color, radius) {
        // one unit long along Y, stretched by `link`
        const mesh = new Mesh(new CylinderGeometry(radius, radius, 1, 10).translate(0, 0.5, 0), new MeshBasicMaterial({ color, name }))
        mesh.material = painter.flat(mesh.material as Source)
        root.add(mesh)
        outlineRigid(root, [mesh], painter)
        const along = new Vector3()
        return {
          mesh,
          link(from, to) {
            along.subVectors(to, from)
            mesh.position.copy(from)
            mesh.scale.set(1, Math.max(along.length(), 1e-4), 1)
            mesh.quaternion.setFromUnitVectors(AXIS_Y, along.normalize())
          },
        }
      },
    }
    posture = setup({ rig, vehicle, animal, parts })
    root.remove(stand.root)
    if (vehicle) vehicle.root.visible = true
    painter.paint()
    wakeScene()
  })
  loaded.catch((error: unknown) => console.warn('[marqueur] modèle 3D indisponible, figurine plate gardée :', error))
  pending.add(loaded)

  return {
    root,
    pose(phase) {
      stand.pose(phase)
      vehicle?.pose(phase)
      animate?.(phase)
      if (posture) {
        // the matrices of the frame, before the bones are turned
        root.updateWorldMatrix(true, true)
        posture(phase)
      }
    },
    setColor(r, g, b) {
      stand.setColor(r, g, b)
      vehicle?.setColor(r, g, b)
      painter.setTrack(r, g, b)
      painter.paint()
    },
    setLight(r, g, b) {
      vehicle?.setLight?.(r, g, b)
      painter.setLight(r, g, b)
      painter.paint()
    },
    setAccent: accent
      ? (color) => {
          painter.setBase(accent, color)
          painter.paint()
        }
      : undefined,
    setNatural(natural) {
      vehicle?.setNatural?.(natural)
      painter.setNatural(natural)
      painter.paint()
    },
  }
}

const SIDES = [
  ['L', 1],
  ['R', -1],
] as const
/** Height of the ankle above the ground or the snow, as for the flat figures. */
const ANKLE = 0.05
const BLACK = '#2b2d30'

/** The kayaker: « Canoe » (Kenney, CC0) with a double paddle, the trunk upright, the legs stretched forward; the paddle rocks with the phase. */
export const kayaker = (stand: () => MarkerModel): MarkerModel =>
  createFigure({
    stand,
    main: 'wood',
    vehicle: { file: 'models/canoe.glb', main: 'wood', length: 3, yaw: 0, colors: { leafsFall: '#3a3f45' } },
    hide: ['Backpack'],
    setup({ rig, parts }) {
      const shaft = parts.rod('Paddle', BLACK, 0.02)
      const blades = SIDES.map(() => parts.box('Paddle', BLACK, [0.36, 0.16, 0.05]))
      rig.seat(new Vector3(0, 0.34, -0.1))
      const centre = new Vector3()
      const along = new Vector3()
      const point = new Vector3()
      const hand = new Vector3()
      const ankle = new Vector3()
      const knee = new Vector3(0, 1, 0)
      const bend = new Vector3()
      const look = new Vector3(0, 1, 0.1)
      return (phase) => {
        const tilt = 0.4 * Math.sin(phase)
        centre.set(0, 0.66 + 0.04 * Math.cos(phase), 0.3)
        along.set(Math.cos(tilt), Math.sin(tilt), 0)
        rig.spine(6)
        rig.neck(look)
        for (const [side, sx] of SIDES) {
          rig.leg(side, ankle.set(0.12 * sx, 0.2, 0.52), knee)
          rig.arm(side, hand.copy(centre).addScaledVector(along, 0.3 * sx), bend.set(sx * 0.6, -1, 0))
        }
        shaft.link(point.copy(centre).addScaledVector(along, -1.05), hand.copy(centre).addScaledVector(along, 1.05))
        blades.forEach((blade, i) => {
          blade.position.copy(centre).addScaledVector(along, i === 0 ? 1.12 : -1.12)
          blade.rotation.z = tilt
        })
      }
    },
  })

/** The two skis under the feet, and the two poles from the hands to the snow. */
function skiGear(parts: Parts, length: number, behind: number) {
  const skis = SIDES.map(() => parts.box('Ski', '#c8372d', [0.1, 0.04, length]))
  const poles = SIDES.map(() => parts.rod('Pole', BLACK, 0.018))
  const ground = new Vector3()
  return {
    /** the ski on side `i` under the foot at `foot`, the pole in the hand at `hand` */
    place(i: number, foot: Vector3, hand: Vector3) {
      skis[i].position.set(foot.x, foot.y - 0.03, foot.z + length / 2 - behind)
      poles[i].link(hand, ground.set(hand.x + 0.04 * SIDES[i][1], 0.02, hand.z - 0.55))
    },
  }
}

/** The downhill skier: the knees bend and stretch on the skis, the trunk leans forward, the poles point back. */
export const skier = (stand: () => MarkerModel): MarkerModel =>
  createFigure({
    stand,
    main: 'Ski',
    hide: ['Backpack'],
    setup({ rig, parts }) {
      const gear = skiGear(parts, 1.7, 0.75)
      const hip = new Vector3()
      const ankle = new Vector3()
      const hand = new Vector3()
      const knee = new Vector3(0, 0.2, 1)
      const bend = new Vector3()
      const look = new Vector3(0, 1, 0.3)
      return (phase) => {
        // a slow rock on the skis: the knees bend and stretch
        rig.seat(hip.set(0, 0.7 + 0.035 * Math.sin(phase * 0.5), -0.04))
        rig.spine(23)
        rig.neck(look)
        SIDES.forEach(([side, sx], i) => {
          rig.leg(side, ankle.set(0.11 * sx, ANKLE, 0.02), knee)
          rig.arm(side, hand.set(0.3 * sx, 0.82, 0.52), bend.set(sx * 0.8, -0.4, -0.3))
          gear.place(i, ankle, hand)
        })
      }
    },
  })

/** The ski tourer: a walker on skis, its backpack on its back, the feet sliding with the stride. */
export const skiTourer = (stand: () => MarkerModel): MarkerModel =>
  createFigure({
    stand,
    main: 'Ski',
    setup({ rig, parts }) {
      const gear = skiGear(parts, 1.6, 0.7)
      const hip = new Vector3()
      const ankle = new Vector3()
      const hand = new Vector3()
      const knee = new Vector3(0, 0.1, 1)
      const bend = new Vector3()
      const look = new Vector3(0, 1, 0.2)
      return (phase) => {
        rig.seat(hip.set(0, 0.84 + 0.008 * Math.cos(2 * phase), 0))
        rig.spine(5)
        rig.neck(look)
        SIDES.forEach(([side, sx], i) => {
          const angle = phase + (i === 0 ? Math.PI : 0)
          rig.leg(side, ankle.set(0.1 * sx, ANKLE + 0.02 * Math.max(0, Math.cos(angle)), 0.2 * Math.sin(angle)), knee)
          rig.arm(side, hand.set(0.2 * sx, 0.91, 0.07 + 0.2 - 0.18 * Math.sin(angle)), bend.set(sx * 0.6, -1, -0.2))
          gear.place(i, ankle, hand)
        })
      }
    },
  })

/** The swimmer: the character lies in the water and does the crawl, its feet beating behind it, its cap in the colour of the track. */
export const swimmer = (stand: () => MarkerModel): MarkerModel =>
  createFigure({
    stand,
    main: 'Cap',
    hide: ['Backpack'],
    setup({ rig, parts }) {
      const cap = parts.ball('Cap', '#e6b422', 0.12)
      cap.scale.set(1, 0.9, 1.1)
      const head = new Vector3()
      const hip = new Vector3(0, 0.1, -0.38)
      const ankle = new Vector3()
      const hand = new Vector3()
      const kneeBend = new Vector3(0, 1, -0.2)
      const elbowBend = new Vector3(0.2, 1, 0)
      const look = new Vector3(0, 0.25, 1)
      return (phase) => {
        rig.seat(hip)
        rig.spine(90)
        rig.neck(look)
        for (const [side, sx] of SIDES) {
          const a = phase + (side === 'L' ? Math.PI : 0)
          // the kick: the feet beat up and down behind the body
          rig.leg(side, ankle.set(0.07 * sx, 0.1 + 0.09 * Math.sin(2 * a), -1.2), kneeBend)
          // the crawl: the hand reaches in front, pulls back under the body, comes back over the water
          const reach = Math.cos(a)
          rig.arm(side, hand.set(0.2 * sx, 0.1 + (Math.sin(a) > 0 ? 0.26 * Math.sin(a) : 0.12 * Math.sin(a)), 0.3 + 0.32 * reach), elbowBend)
        }
        cap.position.copy(rig.head(head)).add(look.clone().multiplyScalar(0.1))
      }
    },
  })

/** The mountaineer: a walker with a helmet in the colour of the track, an ice axe in its right hand, its backpack on its back. */
export const mountaineer = (stand: () => MarkerModel): MarkerModel =>
  createFigure({
    stand,
    main: 'Helmet',
    setup({ rig, parts }) {
      const helmet = parts.ball('Helmet', '#e6b422', 0.13)
      helmet.scale.set(1, 0.85, 1.05)
      const shaft = parts.rod('IceAxe', BLACK, 0.02)
      const crossbar = parts.box('IceAxe', BLACK, [0.28, 0.04, 0.04])
      const head = new Vector3()
      const hip = new Vector3()
      const ankle = new Vector3()
      const hand = new Vector3()
      const tip = new Vector3()
      const knee = new Vector3(0, 0.1, 1)
      const bend = new Vector3()
      const look = new Vector3(0, 1, 0.2)
      const offset = new Vector3()
      return (phase) => {
        const bounce = 0.01 * Math.cos(2 * phase)
        rig.seat(hip.set(0, 0.84 + bounce, 0))
        rig.spine(7)
        rig.neck(look)
        for (const [side, sx] of SIDES) {
          const angle = phase + (side === 'L' ? Math.PI : 0)
          rig.leg(side, ankle.set(0.1 * sx, ANKLE + 0.1 * Math.max(0, Math.cos(angle)), 0.2 * Math.sin(angle)), knee)
          rig.arm(side, hand.set(0.2 * sx, 1.36 + bounce - 0.5, 0.09 - 0.1 * Math.sin(angle)), bend.set(sx * 0.6, -1, -0.2))
          if (side === 'R') {
            // the ice axe held by the head, its spike on the ground in front
            tip.set(hand.x, 0.04, hand.z + 0.1)
            shaft.link(hand, tip)
            crossbar.position.copy(hand).add(offset.set(0, 0.03, 0))
          }
        }
        helmet.position.copy(rig.head(head)).add(offset.set(0, 0.1, 0.01))
      }
    },
  })

/** The horse rider: « Horse » (Quaternius, CC0) at a gallop, the character astride its back, its hands forward on the reins. */
export const horseRider = (stand: () => MarkerModel): MarkerModel =>
  createFigure({
    stand,
    main: 'Main',
    hide: ['Backpack'],
    animal: { file: 'models/horse.glb', clip: 'Gallop', length: 2.3 },
    setup({ rig, animal }) {
      const back = new Vector3()
      const seat = new Vector3()
      const ankle = new Vector3()
      const hand = new Vector3()
      const knee = new Vector3()
      const bend = new Vector3()
      const look = new Vector3(0, 1, 0.15)
      return () => {
        // the rider follows the back of the horse
        animal!.at('Torso2', back)
        rig.seat(seat.set(0, back.y + 0.1, back.z))
        rig.spine(10)
        rig.neck(look)
        for (const [side, sx] of SIDES) {
          rig.leg(side, ankle.set(0.3 * sx, seat.y - 0.46, seat.z + 0.04), knee.set(sx * 0.4, 0.3, 1))
          rig.arm(side, hand.set(0.1 * sx, seat.y + 0.18, seat.z + 0.46), bend.set(sx * 0.6, -1, -0.2))
        }
      }
    },
  })

/** Where the pilot sits (the pelvis), the carabiners and the top of the risers, from the pelvis. */
const SEAT = new Vector3(0, 0.5, 0)
const CARABINER = new Vector3(0.21, 0.42, 0.06)
const RISER = new Vector3(0.23, 0.98, 0.16)
/** Length of the lines from the top of the risers to the middle of the wing (a real wing: about 7 m, 1.75 m pilot). */
const LINES = 3.4
const DARK = '#2b2d30'
/** The paraglider is drawn at this share of its size next to the pilot's (a hiker's): the wing stays within the frame. */
const FIGURE_SCALE = 0.75

/**
 * The paraglider: the wing and its lines built in code (`markerParaglider.ts`), the pilot the « Adventurer » (Quaternius,
 * CC0) sitting a little reclined in a harness, legs forward, hands up at the brake toggles beside the risers.
 */
export const paraglider = (stand: () => MarkerModel): MarkerModel => {
  const inner = createFigure({
    stand,
    main: WING_COLORS.sail[0],
    accent: WING_COLORS.tip[0],
    hide: ['Backpack'],
    setup({ rig, parts }) {
      const seat = SEAT
      rig.seat(seat)
      const top = (side: number) => new Vector3(side * RISER.x, seat.y + RISER.y, RISER.z + seat.z)
      const carabiner = (side: number) => new Vector3(side * CARABINER.x, seat.y + CARABINER.y, seat.z + CARABINER.z)
      const centre = new Vector3(0, seat.y + RISER.y + LINES, RISER.z + 0.1)
      for (const { name, color, geometry } of createWing(centre)) parts.mesh(name, color, geometry)

      // lines: each leaves the wing, gathers per row and per side into a cascade, then into the riser
      const segments: [Vector3, Vector3][] = []
      const a = new Vector3()
      for (const side of [1, -1]) {
        const gathers = LINE_ROWS.map((_, r) => new Vector3(side * 0.3, top(side).y + 1.1 + 0.18 * r, top(side).z + 0.3 - 0.3 * r))
        LINE_ROWS.forEach((x, r) => {
          for (const s of LINE_STATIONS) segments.push([wingPoint(centre, side * s, x, a).clone(), gathers[r]])
          segments.push([gathers[r], top(side)])
        })
        // the riser: from the lines to the carabiner
        segments.push([top(side), carabiner(side)])
      }
      const hands = SIDES.map(([, sx]) => new Vector3(sx * 0.31, seat.y + 0.9, seat.z + 0.16))
      SIDES.forEach(([, sx], i) => {
        // the brake line: from the trailing edge, down to the hand
        segments.push([wingPoint(centre, sx * 0.4, 1, new Vector3()), hands[i]])
      })
      parts.mesh('Lines', DARK, lines(segments, 0.009), false)

      // the harness: a seat pod, a back protector, a rounded rim, and the helmet
      parts.mesh('Harness', DARK, new SphereGeometry(1, 20, 14).scale(0.27, 0.12, 0.42).translate(seat.x, seat.y - 0.06, seat.z + 0.1))
      const back = new SphereGeometry(1, 20, 14)
        .scale(0.25, 0.36, 0.09)
        .rotateX(-0.4)
        .translate(seat.x, seat.y + 0.34, seat.z - 0.2)
      parts.mesh('Harness', DARK, back)
      const helmet = parts.mesh('Helmet', '#e9e9e4', new SphereGeometry(0.17, 18, 14).scale(1, 0.92, 1.1))

      const ankle = new Vector3()
      const knee = new Vector3(0, 1, 0.1)
      const bend = new Vector3()
      const head = new Vector3()
      const look = new Vector3(0, 1, 0.12)
      return () => {
        rig.spine(-22)
        rig.neck(look)
        SIDES.forEach(([side, sx], i) => {
          rig.leg(side, ankle.set(0.1 * sx, seat.y - 0.36, seat.z + 0.74), knee)
          // elbows out and a little down, the forearms running up along the risers
          rig.arm(side, hands[i], bend.set(sx * 1, -0.5, -0.4))
        })
        rig.head(head)
        helmet.position.copy(head).add(bend.set(0, 0.12, -0.01))
      }
    },
  })
  const root = new Group()
  const sway = new Group()
  sway.add(inner.root)
  sway.scale.setScalar(FIGURE_SCALE)
  root.add(sway)
  return {
    ...inner,
    root,
    pose(phase) {
      inner.pose(phase)
      sway.rotation.z = 0.04 * Math.sin(phase)
      sway.rotation.x = 0.025 * Math.sin(phase * 0.5 + 1)
    },
  }
}
