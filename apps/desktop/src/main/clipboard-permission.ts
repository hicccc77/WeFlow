import type { Session, WebContents } from 'electron'

type PermissionTarget = Pick<Session, 'setPermissionCheckHandler' | 'setPermissionRequestHandler'>

/**
 * Deny every browser permission except writing text to the clipboard from the
 * main window: copy buttons call navigator.clipboard.writeText, which Chromium
 * gates on `clipboard-sanitized-write`. Reading the clipboard stays denied.
 */
export function allowOnlyClipboardWrite(target: PermissionTarget, isMainWindow: (contents: WebContents | null) => boolean): void {
  const allowed = (contents: WebContents | null, permission: string) =>
    permission === 'clipboard-sanitized-write' && isMainWindow(contents)
  target.setPermissionCheckHandler((contents, permission) => allowed(contents, permission))
  target.setPermissionRequestHandler((contents, permission, callback) => callback(allowed(contents, permission)))
}
