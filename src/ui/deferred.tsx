import { createElement, useEffect, useState } from 'react'
import type { ComponentType } from 'react'

/**
 * A component in its own chunk, drawn once the chunk is there (`Loading` meanwhile). Not `lazy` + Suspense: React draws
 * a suspended tree again at its lowest priority, and that turn never came while the map loads (seen in the browser, not explained), so the export drawer stayed on « Chargement… » and the inspector empty.
 */
export function deferred<P extends object>(load: () => Promise<ComponentType<P>>, Loading?: ComponentType): ComponentType<P> {
  let loaded: ComponentType<P> | null = null
  let failure: unknown
  let pending: Promise<void> | null = null
  return function Deferred(props: P) {
    const [, redraw] = useState(0)
    useEffect(() => {
      let mounted = true
      pending ??= load().then(
        (component) => void (loaded = component),
        (error: unknown) => void (failure = error ?? new Error('chunk')),
      )
      void pending.then(() => mounted && redraw((n) => n + 1))
      return () => void (mounted = false)
    }, [])
    // a chunk that did not load is an error of this zone (`ErrorBoundary`), as with `lazy`
    if (failure) throw failure
    return loaded ? createElement(loaded, props) : Loading ? <Loading /> : null
  }
}
