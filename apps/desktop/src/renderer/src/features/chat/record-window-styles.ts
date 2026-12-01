/** CSS-in-JS/Vite may populate CSSOM without updating a style element's text. */
export function copyRecordWindowStyles(source: Document, target: Document): void {
  const copies: HTMLElement[] = []
  for (const sheet of Array.from(source.styleSheets)) {
    if (sheet.disabled) continue
    try {
      const style = target.createElement('style')
      style.textContent = Array.from(sheet.cssRules, rule => rule.cssText).join('\n')
      if (sheet.media.mediaText) style.media = sheet.media.mediaText
      style.dataset.recordWindowStyle = ''
      copies.push(style)
    } catch {
      // A cross-origin sheet cannot be inspected. Preserve its absolute URL.
      if (!sheet.href) continue
      const link = target.createElement('link')
      link.rel = 'stylesheet'
      link.href = sheet.href
      link.media = sheet.media.mediaText
      link.dataset.recordWindowStyle = ''
      copies.push(link)
    }
  }
  target.querySelectorAll('[data-record-window-style]').forEach(node => node.remove())
  target.head.append(...copies)
}
