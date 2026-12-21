/**
 * A change made in a panel while the playhead is on a key: the settings the key holds go to the key, the others to the
 * film's settings. Pure module.
 */

/** `patch` split in two: the fields listed in `keySettings`, and the others; a part with no field is undefined. */
export function splitPatch<T extends object, K extends keyof T>(
  patch: Partial<T>,
  keySettings: readonly K[],
): { onKey?: Partial<Pick<T, K>>; onFilm?: Partial<T> } {
  const held = (field: string) => (keySettings as readonly string[]).includes(field)
  const part = (keep: (field: string) => boolean) => {
    const entries = Object.entries(patch).filter(([field]) => keep(field))
    return entries.length > 0 ? Object.fromEntries(entries) : undefined
  }
  return { onKey: part(held) as Partial<Pick<T, K>> | undefined, onFilm: part((field) => !held(field)) as Partial<T> | undefined }
}
