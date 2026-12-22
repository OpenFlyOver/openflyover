/** The setting of the infographics on the relief (`settings.ground`, a trial), without three.js: the store reads it at startup. */
export const GROUND_ZONES = ['aucune', 'pente', 'altitude'] as const
export type GroundZones = (typeof GROUND_ZONES)[number]

export interface GroundSettings {
  /** ground tinted by slope class or by altitude band (terrain/groundZonesShader.ts) */
  zones: GroundZones
  /** the boundary line of the trial (scene/GroundLayer.tsx) */
  line: boolean
}
export const DEFAULT_GROUND: GroundSettings = { zones: 'aucune', line: false }
export const isValidGround = (v: GroundSettings) => GROUND_ZONES.includes(v.zones)
