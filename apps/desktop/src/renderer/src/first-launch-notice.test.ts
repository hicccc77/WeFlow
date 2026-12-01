import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { FIRST_LAUNCH_NOTICE_COPY, FIRST_LAUNCH_NOTICE_MIN_READ_MS } from '../../shared/first-launch-notice.ts'

test('first-launch notice copy, 10s countdown, and top-layer modal invariants hold', () => {
  assert.equal(FIRST_LAUNCH_NOTICE_MIN_READ_MS, 10_000)
  assert.ok(FIRST_LAUNCH_NOTICE_COPY.title.length > 0)
  assert.ok(FIRST_LAUNCH_NOTICE_COPY.sections.length >= 2)
  for (const section of FIRST_LAUNCH_NOTICE_COPY.sections) {
    assert.ok(section.heading.length > 0)
    assert.ok(section.paragraphs.length > 0)
  }

  const dialogSource = readFileSync(new URL('./components/FirstLaunchNoticeDialog.tsx', import.meta.url), 'utf8')
  assert.match(dialogSource, /<MotionDialog[\s\S]*managed[\s\S]*onCancel=/)
  assert.match(dialogSource, /event\.preventDefault\(\)/)
  assert.match(dialogSource, /disabled=\{!canAccept\}/)
  assert.match(dialogSource, /document\.body/)

  const appSource = readFileSync(new URL('./App.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(appSource, /localStorage/)
  assert.match(appSource, /getFirstLaunchNoticeStatus/)
  assert.match(appSource, /acceptFirstLaunchNotice/)
})
