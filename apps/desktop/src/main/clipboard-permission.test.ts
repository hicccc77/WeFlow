import assert from 'node:assert/strict'
import test from 'node:test'
import type { WebContents } from 'electron'
import { allowOnlyClipboardWrite } from './clipboard-permission.ts'

test('only the main window may write, never read, the clipboard', () => {
  const main = {} as WebContents
  const other = {} as WebContents
  let check: ((contents: WebContents | null, permission: string) => boolean) | undefined
  let request: ((contents: WebContents, permission: string, callback: (granted: boolean) => void) => void) | undefined
  allowOnlyClipboardWrite({
    setPermissionCheckHandler: handler => { check = handler as typeof check },
    setPermissionRequestHandler: handler => { request = handler as unknown as typeof request },
  }, contents => contents === main)
  assert.equal(check!(main, 'clipboard-sanitized-write'), true)
  for (const [contents, permission] of [[main, 'clipboard-read'], [main, 'notifications'], [main, 'media'], [other, 'clipboard-sanitized-write'], [null, 'clipboard-sanitized-write']] as const) {
    assert.equal(check!(contents, permission), false, permission)
  }
  const answers: boolean[] = []
  request!(main, 'clipboard-sanitized-write', granted => answers.push(granted))
  request!(main, 'clipboard-read', granted => answers.push(granted))
  request!(other, 'clipboard-sanitized-write', granted => answers.push(granted))
  assert.deepEqual(answers, [true, false, false])
})
