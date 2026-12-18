/**
 * A small pool of module workers (`tile.worker.ts`) that decode and mesh the terrain tiles, so a tile arriving during
 * the film costs the page little more than the attachment of its buffers. Each worker handles one tile at a time.
 * `buildTileOffThread` resolves with undefined where a worker cannot do it (no Worker or OffscreenCanvas, a test, an
 * image that is not an ImageBitmap, a worker that fails): the caller then builds the tile on the main thread, so the
 * result is the same and the only difference is where the time is spent. A worker that dies is dropped for good; one
 * that stops answering (`WORKER_ANSWER_TIMEOUT_MS`) is replaced.
 * The first tile of the session is also built by the page and the two compared (`verify`): a WebView whose worker reads
 * pixels back differently from the page (not every one was tried) would otherwise corrupt the relief unseen.
 */
import { BITMAP_OPTIONS } from './fetch'
import { cropWindow } from './dem'
import type { TileMeshArrays } from './mesh'
import { runTileJob, type MeshJob, type TileJob, type TileResult } from './tileJob'
import { noteTileBuilt, noteWorkersDropped, noteWorkersStarted, noteWorkersUnsupported } from './tileWorkerStatus'

const MAX_WORKERS = 4
/**
 * A worker that holds a request this long is taken for dead (iOS can kill one without a word): its tiles go to the
 * page and it is replaced. A tile takes well under a second, so only a worker that no longer answers gets there.
 */
export const WORKER_ANSWER_TIMEOUT_MS = 30_000

interface Slot {
  worker: Worker
  busy: number
}

/** undefined: not tried yet, null: unavailable */
let slots: Slot[] | null | undefined
let nextId = 0
const pending = new Map<number, { slot: Slot; done: (result?: TileResult | TileMeshArrays) => void; timer: ReturnType<typeof setTimeout> }>()

/** Drop the workers for good; the tiles they still hold are built by the page. */
function retire(): void {
  noteWorkersDropped()
  const dead = slots
  slots = null
  dead?.forEach(({ worker }) => worker.terminate())
  for (const { done, timer } of pending.values()) {
    clearTimeout(timer)
    done()
  }
  pending.clear()
}

/** A worker that did not answer in time: a new one in its place, the tiles it held built by the page. */
function replace(slot: Slot): void {
  slot.worker.terminate()
  try {
    slot.worker = spawn()
  } catch {
    return retire()
  }
  slot.busy = 0
  for (const [id, entry] of pending) {
    if (entry.slot !== slot) continue
    pending.delete(id)
    clearTimeout(entry.timer)
    entry.done()
  }
}

/** Send `message` to the least busy worker; resolves with its answer, or undefined (the page builds it). */
function ask<T extends TileResult | TileMeshArrays>(live: Slot[], message: object, transfer: Transferable[] = []): Promise<T | undefined> {
  const slot = live.reduce((best, s) => (s.busy < best.busy ? s : best))
  return new Promise<T | undefined>((resolve) => {
    const id = nextId++
    const timer = setTimeout(() => replace(slot), WORKER_ANSWER_TIMEOUT_MS)
    pending.set(id, { slot, done: resolve as (result?: TileResult | TileMeshArrays) => void, timer })
    slot.busy++
    try {
      slot.worker.postMessage({ id, ...message }, transfer)
    } catch {
      pending.delete(id)
      clearTimeout(timer)
      slot.busy--
      resolve(undefined)
    }
  })
}

function spawn(): Worker {
  const worker = new Worker(new URL('./tile.worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = (event: MessageEvent<{ id: number; result?: TileResult; mesh?: TileMeshArrays; unsupported?: true }>) => {
    const { id, result, mesh, unsupported } = event.data
    const entry = pending.get(id)
    if (!entry) return
    pending.delete(id)
    clearTimeout(entry.timer)
    entry.slot.busy--
    entry.done(result ?? mesh)
    if (unsupported) retire()
  }
  worker.onerror = retire
  worker.onmessageerror = retire
  return worker
}

function start(): Slot[] | null {
  const supported = typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined' && typeof ImageBitmap !== 'undefined'
  if (!supported) {
    noteWorkersUnsupported()
    return null
  }
  try {
    const count = Math.max(1, Math.min(MAX_WORKERS, (navigator.hardwareConcurrency || 2) - 1))
    const pool = Array.from({ length: count }, () => ({ worker: spawn(), busy: 0 }))
    noteWorkersStarted(count)
    return pool
  } catch {
    noteWorkersUnsupported()
    return null
  }
}

/** The first tile a worker built, checked against the page's own (`verify`): null when they agree, else the page's tile. */
let firstTile: Promise<TileResult | null> | undefined

const sameTile = (a: TileResult, b: TileResult) =>
  a.grid.width === b.grid.width &&
  a.grid.height === b.grid.height &&
  a.grid.data.length === b.grid.data.length &&
  a.grid.data.every((h, i) => Object.is(h, b.grid.data[i])) && // NaN (no data) in the same places
  Object.is(a.mesh.minHeight, b.mesh.minHeight) &&
  Object.is(a.mesh.maxHeight, b.mesh.maxHeight)

/** A worker that does not give what the page gives is dropped for good: the page's tile stands, and so do the next ones. */
async function verify(job: TileJob, fromWorker: TileResult): Promise<TileResult | null> {
  const own = runTileJob(job)
  if (sameTile(own, fromWorker)) return null
  console.warn('[terrain] tuiles décodées en arrière-plan : le résultat diffère de celui du thread principal, travail en arrière-plan abandonné')
  retire()
  return own
}

export async function buildTileOffThread(job: TileJob): Promise<TileResult | undefined> {
  const result = await viaWorker(job)
  if (!result) return undefined
  const first = firstTile === undefined
  firstTile ??= verify(job, result)
  try {
    const own = await firstTile
    if (own === null) noteTileBuilt()
    return own === null ? result : first ? own : undefined
  } catch {
    // the page cannot build this tile itself: the next one is the check (and this one fails where the engine builds it)
    firstTile = undefined
    return undefined
  }
}

async function viaWorker(job: TileJob): Promise<TileResult | undefined> {
  if (slots === undefined) slots = start()
  if (!slots || !(job.bitmap instanceof ImageBitmap)) return undefined
  try {
    // The fetcher keeps its bitmap (cache): the worker gets a copy, handed over. Cheaper for the page than cloning it.
    // Of a tile cut from a tile higher up (`job.crop`), only its pixels and their margin, the crop moved to match.
    let bitmap: ImageBitmap
    if (job.crop) {
      const w = cropWindow(job.crop, job.bitmap.width, job.bitmap.height)
      bitmap = await createImageBitmap(job.bitmap, w.x, w.y, w.width, w.height, BITMAP_OPTIONS)
      job = { ...job, crop: { ...job.crop, x: job.crop.x - w.x, y: job.crop.y - w.y } }
    } else {
      bitmap = await createImageBitmap(job.bitmap, BITMAP_OPTIONS)
    }
    const live = slots // the pool may have been dropped meanwhile
    if (!live) return undefined
    try {
      return await ask<TileResult>(live, { job: { ...job, bitmap } }, [bitmap])
    } finally {
      bitmap.close() // a no-op once handed over; frees it when the message could not be sent
    }
  } catch {
    return undefined
  }
}

/**
 * The mesh arrays of a grid the page holds (rebuilt after an exaggeration change) from a worker; undefined where it
 * cannot (no worker, a worker that fails): the page then meshes the grid itself. The grid is copied to the worker.
 */
export async function buildMeshOffThread(job: MeshJob): Promise<TileMeshArrays | undefined> {
  if (slots === undefined) slots = start()
  if (!slots) return undefined
  return ask<TileMeshArrays>(slots, { meshJob: job })
}
