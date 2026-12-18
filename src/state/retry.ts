/**
 * New tries of the fetches that failed (weather, OpenStreetMap layers). The status bar sees them all: it counts a try after
 * a growing wait, and what loads a layer asks again when the count changes. See docs/architecture/interface.md "Failed fetches".
 */
import { create } from 'zustand'

export const useRetryStore = create<{ tries: number }>()(() => ({ tries: 0 }))

/** Waits before the first new tries, in seconds; the last one is kept for the following ones. */
const RETRY_WAITS_S = [10, 30, 60, 300]

/** Wait before the next try, after `done` tries in a row that left something failed. */
export const retryDelayMs = (done: number): number => RETRY_WAITS_S[Math.min(done, RETRY_WAITS_S.length - 1)] * 1000
