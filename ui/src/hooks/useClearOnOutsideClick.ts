import { useEffect, useRef, type RefObject } from 'react'

// Clears a list's selection when the user presses anywhere except one of its rows
// (empty space inside the list counts as outside) or an element marked data-keep-selection,
// such as the buttons that act on the selection.
export function useClearOnOutsideClick(listRef: RefObject<HTMLElement | null>, rowSelector: string, active: boolean, clear: () => void) {
  const clearRef = useRef(clear)
  clearRef.current = clear

  useEffect(() => {
    if (!active) return
    function onPointerDown(event: PointerEvent) {
      const list = listRef.current
      const target = event.target as Element | null
      if (!list || !target) return
      if (target.closest('[data-keep-selection]')) return
      if (list.contains(target)) {
        if (target.closest(rowSelector)) return
        // A press on the list's own scrollbar isn't a click on empty space.
        if (target === list && event.offsetX >= list.clientWidth) return
      }
      clearRef.current()
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [listRef, rowSelector, active])
}
