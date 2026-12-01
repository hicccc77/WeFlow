/**
 * Where floating layers are portalled. Inside an open modal `<dialog>` they must stay in
 * its top layer; elsewhere they go to the body of the document showing the anchor, which also escapes any ancestor whose
 * `backdrop-filter` would otherwise become the containing block of fixed children.
 */
export function overlayHost(el: Element | null | undefined): HTMLElement {
  return (el?.closest<HTMLElement>('dialog[open]')) ?? el?.ownerDocument.body ?? document.body
}

/** The window that displays `el`: the main window, or a popup the page rendered into. */
export function ownerWindow(el: Element | null | undefined): Window {
  return el?.ownerDocument.defaultView ?? window
}

/** Portal windows have their own Node constructor; the main window's instanceof rejects their nodes. */
export function containsEventTarget(el: Element | null | undefined, target: EventTarget | null): boolean {
  const NodeType = el?.ownerDocument.defaultView?.Node
  return Boolean(el && NodeType && target instanceof NodeType && el.contains(target))
}
