/** Helpers shared by the primitive tests (jsdom): React Aria opens and closes its overlays over a few frames. */
import { act } from 'react'

/** Lets the pending frames run: the focus goes back to the trigger a frame after an overlay is gone. */
export const nextFrame = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 50))))

/** A `keydown` of `k` on `el`, as a user's key press. */
export const key = (el: Element, k: string) => act(async () => void el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })))
