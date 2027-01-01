import { useEffect, useRef } from 'react'
import { onPhone } from './phoneApp'

const usable = (el: Element | null): el is HTMLElement => el instanceof HTMLElement && el !== document.body && el.isConnected && el.checkVisibility()
/** Gives the keyboard to the message box, unless something lies over it. */
export function toBox() {
  // There it would bring up the keyboard, over half of what the user wants to read.
  if (onPhone()) return
  const el = document.querySelector('.settings') ?? document.querySelector('.stage .composer textarea')
  if (!usable(el)) return
  el.focus({ preventScroll: true })
  if (el instanceof HTMLTextAreaElement) el.setSelectionRange(el.value.length, el.value.length)
}
/** For what opens over the rest: once it is gone, the keyboard goes back to where it was. Without that it would belong to nothing, and neither typing nor Escape would do anything. */
export function useGiveBack() {
  const from = useRef(document.activeElement)
  useEffect(() => {
    // Development mode runs effects twice.
    let gone = false
    return () => {
      gone = true
      setTimeout(() => {
        // Whatever took the keyboard meanwhile keeps it.
        if (!gone || !document.hasFocus() || (document.activeElement && document.activeElement !== document.body)) return
        if (usable(from.current)) from.current.focus({ preventScroll: true })
        if (document.activeElement === document.body) toBox()
      })
    }
  }, [])
}

/** Typing with the keyboard on nothing in particular, such as a thread in the list that was clicked, goes into the message box. */
export function typedOutside(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing || e.key.length !== 1 || e.key === ' ' || e.ctrlKey || e.metaKey || e.altKey) return
  const at = e.target as Element
  if (at !== document.body && !at.closest('.sidebar, .timeline-box, .topbar, .chat > header')) return
  if (at.closest('input, textarea, select, [contenteditable]') || document.querySelector('.overlay, .menu-box, .viewer, [role=dialog]')) return
  toBox()
}
