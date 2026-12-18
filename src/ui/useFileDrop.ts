/**
 * Files dropped anywhere on the window: tracks imported, a project opened. Apart from App.tsx: the listeners and the
 * one state they set, `dragging` (files are held over the window and would be taken), which App shows as a veil.
 */
import { useEffect, useState } from 'react'
import { getPlatform } from '../platform'
import { openFiles } from './projectActions'
import { isFileDrag } from './shell'
import { isExporting } from './shellEnv'

export function useFileDrop(): boolean {
  const [dragging, setDragging] = useState(false)

  // files dropped anywhere: tracks imported, a project opened; the timeline keeps its own drop (photos)
  useEffect(() => {
    const onDragOver = (e: DragEvent) => {
      if (!isFileDrag(e.dataTransfer?.types)) return
      if (e.defaultPrevented) {
        setDragging(false)
        return
      }
      // without this, the browser would open the dropped file in place of the app
      e.preventDefault()
      const accepted = !isExporting()
      if (e.dataTransfer) e.dataTransfer.dropEffect = accepted ? 'copy' : 'none'
      setDragging(accepted)
    }
    const onDragLeave = (e: DragEvent) => {
      // the pointer left the window
      if (!e.relatedTarget) setDragging(false)
    }
    const onDrop = (e: DragEvent) => {
      setDragging(false)
      if (e.defaultPrevented || !isFileDrag(e.dataTransfer?.types)) return
      e.preventDefault()
      const files = getPlatform().droppedFiles(e.dataTransfer)
      if (files.length > 0 && !isExporting()) void openFiles(files)
    }
    const stop = () => setDragging(false)
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('drop', onDrop)
    window.addEventListener('dragend', stop)
    return () => {
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('drop', onDrop)
      window.removeEventListener('dragend', stop)
    }
  }, [])

  return dragging
}
