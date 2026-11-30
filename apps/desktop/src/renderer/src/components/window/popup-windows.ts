/** The separate windows this renderer draws into through portals (records, search, results). */
const open = new Set<Window>()

export function trackPopupWindow(view: Window): () => void {
  open.add(view)
  return () => { open.delete(view) }
}

/** The popup the user is working in, if one has focus: a confirmation asked from it opens there. */
export function focusedPopupWindow(): Window | null {
  for (const view of open) {
    try { if (!view.closed && view.document.hasFocus()) return view } catch { /* a closing window */ }
  }
  return null
}
