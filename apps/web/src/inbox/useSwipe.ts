// Swipe a row to the left on a phone (LIN-874): its two actions (Remind, Done) come out from behind it, as in Mail.
// A short swipe snaps back; past half the actions' width it stays open until a tap. Only one row is open at a time.
// Below 720px only; elsewhere the row's own buttons are there.
import { type CSSProperties, type TouchEvent, useCallback, useRef, useState } from 'react'

/** The width of the actions behind the row (two buttons of 76px, mobile.css `.r-swipe`). */
export const SWIPE_WIDTH = 152

const PHONE_QUERY = '(max-width: 719px)'
let closeOpenRow: (() => void) | null = null

type Gesture = { x: number; y: number; base: number; axis: 'x' | 'y' | null }

export function useSwipe(enabled: boolean) {
  const [offset, setOffset] = useState(0)
  const [dragging, setDragging] = useState(false)
  const gesture = useRef<Gesture | null>(null)
  // A swipe ends with a click on the row: that click must not open the call.
  const swallowClick = useRef(false)
  const close = useCallback(() => {
    setOffset(0)
    if (closeOpenRow === close) closeOpenRow = null
  }, [])

  const onTouchStart = (e: TouchEvent) => {
    if (!enabled || e.touches.length !== 1 || !window.matchMedia(PHONE_QUERY).matches) return
    const touch = e.touches[0]!
    gesture.current = { x: touch.clientX, y: touch.clientY, base: offset, axis: null }
  }
  const onTouchMove = (e: TouchEvent) => {
    const g = gesture.current
    if (!g) return
    const touch = e.touches[0]!
    const dx = touch.clientX - g.x
    const dy = touch.clientY - g.y
    if (!g.axis) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return
      g.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
      if (g.axis === 'x') {
        if (closeOpenRow && closeOpenRow !== close) closeOpenRow()
        setDragging(true)
      }
    }
    if (g.axis !== 'x') return
    setOffset(Math.min(0, Math.max(-SWIPE_WIDTH * 1.25, g.base + dx)))
  }
  const onTouchEnd = () => {
    const g = gesture.current
    gesture.current = null
    if (!g || g.axis !== 'x') return
    swallowClick.current = true
    setDragging(false)
    setOffset(current => {
      const open = current < -SWIPE_WIDTH / 2
      closeOpenRow = open ? close : closeOpenRow === close ? null : closeOpenRow
      return open ? -SWIPE_WIDTH : 0
    })
  }

  /** For the row's click: true when the click belongs to a swipe, or only closes the open row. */
  const takeClick = () => {
    if (swallowClick.current) {
      swallowClick.current = false
      return true
    }
    if (offset !== 0) {
      close()
      return true
    }
    if (closeOpenRow) {
      closeOpenRow()
      return true
    }
    return false
  }

  return {
    shown: dragging || offset !== 0,
    className: dragging ? 'is-swiping' : offset !== 0 ? 'is-swiped' : undefined,
    style: (offset !== 0 ? { '--swipe': `${offset}px` } : undefined) as CSSProperties | undefined,
    handlers: { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel: onTouchEnd },
    takeClick,
    close,
  }
}
