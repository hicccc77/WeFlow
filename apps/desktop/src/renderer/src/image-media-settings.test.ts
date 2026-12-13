import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { ImageMediaSettingsController, imageMediaErrorLabel, imageMediaPresentation, imageMediaQueryKeys, safeImageMediaCode, type ImageMediaSettingsState } from './image-media-settings.ts'

const emptyStatus = { detected: false, usable: false, enabled: false, verified: false, automaticSupported: true, memoryScanSupported: false, provider: '', sampleUri: '', errorCode: '' }
const configured = { ...emptyStatus, detected: true, usable: true, enabled: true }
const ready = { ...configured, verified: true }
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
function setup(overrides = {}) {
  const states: ImageMediaSettingsState[] = []
  const calls: unknown[][] = []
  const refreshed: unknown[][] = []
  const api = {
    getImageStatus: async (account: string, verify: boolean) => { calls.push(['status', account, verify]); return emptyStatus },
    configureImageKeyAuto: async (account: string) => { calls.push(['auto', account]); return configured },
    configureImageKeyMemory: async (account: string) => { calls.push(['memory', account]); return configured },
    configureImageKeyManual: async (account: string, xor: number, aes: string) => { calls.push(['manual', account, xor, aes]); return configured },
    clearImageKey: async (account: string) => { calls.push(['clear', account]); return emptyStatus },
    ...overrides
  }
  const controller = new ImageMediaSettingsController(api, state => states.push(state), (account, cleared) => refreshed.push([account, cleared]))
  controller.selectAccount('account-a')
  return { controller, states, calls, refreshed }
}

test('opening image settings reads metadata without a sample scan; verification is explicit', async () => {
  const fixture = setup()
  await fixture.controller.run('status')
  await fixture.controller.run('verify')
  assert.deepEqual(fixture.calls, [['status', 'account-a', false], ['status', 'account-a', true]])
  assert.deepEqual(fixture.refreshed, [['account-a', false]])
  assert.equal(fixture.states.at(-1)?.operation, null)
})

test('auto/manual configure and clear call real APIs and refresh only that account', async () => {
  const fixture = setup()
  await fixture.controller.run('auto')
  await fixture.controller.run('manual', { xorKey: 0, aesKeyHex: 'a'.repeat(32) })
  await fixture.controller.run('clear')
  assert.deepEqual(fixture.calls, [['auto', 'account-a'], ['manual', 'account-a', 0, 'a'.repeat(32)], ['clear', 'account-a']])
  assert.deepEqual(fixture.refreshed, [['account-a', false], ['account-a', false], ['account-a', true]])
  assert.deepEqual(imageMediaQueryKeys('account-a'), [['message-media', 'account-a'], ['message-image-bytes', 'account-a']])
  assert.equal(JSON.stringify(fixture.states).includes('a'.repeat(32)), false)
})

test('memory scan is its own user-triggered API call and refreshes that account', async () => {
  const fixture = setup()
  await fixture.controller.run('memory')
  assert.deepEqual(fixture.calls, [['memory', 'account-a']])
  assert.deepEqual(fixture.refreshed, [['account-a', false]])
  assert.equal(fixture.states.at(-1)?.operation, null)
})

test('duplicate clicks stay single-flight until the original operation settles', async () => {
  const pending = deferred<typeof emptyStatus>()
  let calls = 0
  const fixture = setup({ configureImageKeyAuto: () => { calls++; return pending.promise } })
  const first = fixture.controller.run('auto')
  await fixture.controller.run('auto')
  await fixture.controller.run('verify')
  assert.equal(calls, 1)
  assert.deepEqual(fixture.calls, [])
  assert.equal(fixture.states.at(-1)?.operation, 'auto')
  pending.resolve(ready)
  await first
  assert.equal(fixture.states.at(-1)?.operation, null)
  assert.equal(fixture.states.at(-1)?.status?.verified, true)
})

test('account switch discards late success without releasing the new account request', async () => {
  const first = deferred<typeof emptyStatus>()
  const second = deferred<typeof emptyStatus>()
  const fixture = setup({ getImageStatus: (account: string) => account === 'account-a' ? first.promise : second.promise })
  const oldRead = fixture.controller.run('status')
  fixture.controller.selectAccount('account-b')
  const newRead = fixture.controller.run('status')
  first.resolve(ready)
  await oldRead
  assert.equal(fixture.states.at(-1)?.accountId, 'account-b')
  assert.equal(fixture.states.at(-1)?.operation, 'status')
  assert.equal(fixture.states.at(-1)?.status, null)
  second.resolve(emptyStatus)
  await newRead
  assert.equal(fixture.states.at(-1)?.operation, null)
  assert.equal(fixture.states.at(-1)?.status?.enabled, false)
  assert.deepEqual(fixture.refreshed, [])
})

test('late failure after unmount cannot publish or refresh media', async () => {
  const pending = deferred<typeof emptyStatus>()
  const fixture = setup({ configureImageKeyAuto: () => pending.promise })
  const running = fixture.controller.run('auto')
  fixture.controller.dispose()
  const before = fixture.states.length
  pending.reject(new Error('secret-body IMAGE_KEY_WORKER_TIMEOUT'))
  await running
  assert.equal(fixture.states.length, before)
  assert.deepEqual(fixture.refreshed, [])
})

test('successful mutations after account switch refresh the original account without publishing stale UI', async () => {
  for (const operation of ['auto', 'manual', 'clear'] as const) {
    const mutation = deferred<typeof emptyStatus>()
    const nextRead = deferred<typeof emptyStatus>()
    const fixture = setup({
      configureImageKeyAuto: () => mutation.promise,
      configureImageKeyManual: () => mutation.promise,
      clearImageKey: () => mutation.promise,
      getImageStatus: () => nextRead.promise
    })
    const running = fixture.controller.run(operation, { xorKey: 0, aesKeyHex: 'a'.repeat(32) })
    fixture.controller.selectAccount('account-b')
    const reading = fixture.controller.run('status')
    const before = fixture.states.length
    mutation.resolve(operation === 'clear' ? emptyStatus : ready)
    await running
    assert.deepEqual(fixture.refreshed, [['account-a', operation === 'clear']])
    assert.equal(fixture.states.length, before)
    assert.equal(fixture.states.at(-1)?.accountId, 'account-b')
    assert.equal(fixture.states.at(-1)?.operation, 'status')
    assert.equal(fixture.states.at(-1)?.status, null)
    nextRead.resolve(emptyStatus)
    await reading
  }
})

test('successful mutations after unmount refresh their account but cannot publish', async () => {
  for (const operation of ['auto', 'manual', 'clear'] as const) {
    const mutation = deferred<typeof emptyStatus>()
    const fixture = setup({ configureImageKeyAuto: () => mutation.promise, configureImageKeyManual: () => mutation.promise, clearImageKey: () => mutation.promise })
    const running = fixture.controller.run(operation, { xorKey: 0, aesKeyHex: 'a'.repeat(32) })
    fixture.controller.dispose()
    const before = fixture.states.length
    mutation.resolve(operation === 'clear' ? emptyStatus : ready)
    await running
    assert.deepEqual(fixture.refreshed, [['account-a', operation === 'clear']])
    assert.equal(fixture.states.length, before)
  }
})

test('errors settle busy state, hide secrets, and allow a later retry', async () => {
  let attempt = 0
  const fixture = setup({ configureImageKeyAuto: async () => {
    if (attempt++ === 0) throw new Error('IPC C:\\secret\\material 0123456789abcdef0123456789abcdef IMAGE_KEY_WORKER_TIMEOUT')
    return configured
  } })
  await fixture.controller.run('auto')
  assert.equal(fixture.states.at(-1)?.operation, null)
  assert.equal(fixture.states.at(-1)?.errorCode, 'IMAGE_KEY_WORKER_TIMEOUT')
  assert.equal(JSON.stringify(fixture.states).includes('secret'), false)
  await fixture.controller.run('auto')
  assert.equal(fixture.states.at(-1)?.errorCode, '')
  assert.equal(fixture.states.at(-1)?.status?.enabled, true)
  assert.equal(safeImageMediaCode('PRIVATE_UNLISTED_DIAGNOSTIC /private/key'), 'IMAGE_MEDIA_OPERATION_FAILED')
})

test('invalid manual inputs are never dispatched or persisted', async () => {
  const fixture = setup()
  for (const input of [undefined, { xorKey: 256, aesKeyHex: 'a'.repeat(32) }, { xorKey: 0, aesKeyHex: 'secret' }]) await fixture.controller.run('manual', input)
  assert.deepEqual(fixture.calls, [])
  assert.equal(fixture.states.at(-1)?.errorCode, 'IMAGE_KEY_INPUT_INVALID')
})

test('bounded sample scanning and key-helper timeouts retain safe actionable diagnostics', () => {
  for (const [code, wording] of [
    ['IMAGE_KEY_TEMPLATE_NOT_FOUND', '近期图片'],
    ['IMAGE_KEY_SCAN_LIMIT', '上限'],
    ['IMAGE_KEY_CODE_NOT_FOUND', '缓存尚未准备好'],
    ['IMAGE_KEY_SCAN_NO_MATCH', '缓存或微信内存'],
    ['IMAGE_MEDIA_SAMPLE_SCAN_LIMIT', '近期图片'],
    ['IMAGE_MEDIA_SAMPLE_NOT_FOUND', '已下载'],
    ['IMAGE_MEDIA_SAMPLE_UNAVAILABLE', '图片目录'],
    ['IMAGE_MEDIA_VERIFICATION_TIMEOUT', '重新检测'],
    ['KEY_HELPER_TIMEOUT', '自动获取'],
    ['ENGINE_REQUEST_QUEUE_TIMEOUT', '尚未开始'],
    ['IMAGE_KEY_PROCESS_NOT_FOUND', '微信进程'],
    ['IMAGE_KEY_MEMORY_SCAN_FAILED', '内存扫描'],
    ['IMAGE_KEY_MEMORY_SCAN_UNAVAILABLE', '手动输入'],
    ['IMAGE_KEY_PROVIDER_NOT_CONFIGURED', '重启 WeFlow-Lite'],
    ['IMAGE_KEY_PROVIDER_AUTH_FAILED', '校验失败'],
    ['IMAGE_KEY_HELPER_FAILED', 'image-key.log'],
    ['IMAGE_KEY_HELPER_OUTPUT_INVALID', 'image-key.log'],
    ['IMAGE_KEY_HELPER_START_FAILED', '重新安装'],
    ['KEY_RUNTIME_POLICY_REJECTED', '环境异常'],
    ['IMAGE_KEY_DAT_VERIFICATION_FAILED', '无法解开'],
    ['IMAGE_KEY_RESPONSE_INVALID', 'image-key.log'],
    ['IMAGE_KEY_AUTO_PLATFORM_UNSUPPORTED', '手动输入']
  ]) {
    assert.equal(safeImageMediaCode(new Error(`IPC C:\\private\\sample ${code}`)), code)
    assert.ok(imageMediaErrorLabel(code).includes(wording))
    assert.equal(imageMediaErrorLabel(code).includes('private'), false)
  }
  assert.notEqual(imageMediaErrorLabel('IMAGE_KEY_SCAN_LIMIT'), imageMediaErrorLabel('IMAGE_KEY_TEMPLATE_NOT_FOUND'))
  assert.doesNotMatch(imageMediaErrorLabel('IMAGE_KEY_SCAN_LIMIT'), /未找到|没有样本|打开一张图片/)
  assert.equal(safeImageMediaCode(new Error('Error: SECURITY_RUNTIME_POLICY_REJECTED')), 'SECURITY_RUNTIME_POLICY_REJECTED')
  assert.equal(safeImageMediaCode(new Error('Error: KEY_HELPER_FAILED')), 'KEY_HELPER_FAILED')
  assert.equal(safeImageMediaCode(new Error('Error: KEY_VAULT_PIPE_FAILED')), 'KEY_VAULT_PIPE_FAILED')
  assert.equal(safeImageMediaCode(new Error('Error: ENGINE_STOPPED')), 'ENGINE_STOPPED')
  assert.equal(imageMediaErrorLabel('SECURITY_RUNTIME_POLICY_REJECTED'), '环境异常')
  assert.equal(imageMediaErrorLabel('RUNTIME_SESSION_REJECTED'), '环境异常')
})

test('incomplete sample validation preserves saved keys instead of calling them missing or invalid', () => {
  for (const errorCode of ['IMAGE_MEDIA_SAMPLE_SCAN_LIMIT', 'IMAGE_MEDIA_SAMPLE_NOT_FOUND', 'IMAGE_MEDIA_SAMPLE_UNAVAILABLE', 'IMAGE_MEDIA_VERIFICATION_TIMEOUT', 'NATIVE_IMAGE_MEDIA_INDEX_PENDING']) {
    for (const state of [
      { accountId: 'a', status: { ...configured, errorCode }, operation: null, errorCode: '' },
      { accountId: 'a', status: configured, operation: null, errorCode }
    ]) {
      const presentation = imageMediaPresentation(state)
      assert.equal(presentation.label, '待验证')
      assert.equal(presentation.tone, 'neutral')
      assert.match(presentation.summary, /密钥已保存/)
      assert.doesNotMatch(presentation.summary, /尚未设置|验证失败|重新获取密钥/)
    }
  }
})

test('presentation distinguishes verified usable, saved unverified, missing and failed states', () => {
  const state: ImageMediaSettingsState = { accountId: 'a', status: emptyStatus, operation: null, errorCode: '' }
  assert.equal(imageMediaPresentation(state).label, '未设置')
  assert.equal(imageMediaPresentation({ ...state, status: configured }).label, '已配置')
  assert.equal(imageMediaPresentation({ ...state, status: ready }).label, '可用')
  assert.equal(ready.sampleUri, '')
  assert.equal(imageMediaPresentation({ ...state, status: { ...ready, usable: false } }).label, '已配置')
  assert.equal(imageMediaPresentation({ ...state, operation: 'verify' }).label, '检测中')
  assert.equal(imageMediaPresentation({ ...state, errorCode: 'IMAGE_KEY_WORKER_TIMEOUT' }).label, '失败')
  assert.equal(imageMediaPresentation({ ...state, status: ready, errorCode: 'ENGINE_REQUEST_QUEUE_TIMEOUT' }).label, '后台繁忙')
  assert.equal(imageMediaPresentation({ ...state, status: { ...emptyStatus, errorCode: 'IMAGE_KEY_NOT_CONFIGURED' } }).label, '未设置')
})

test('image settings masks drafts, retains correction inputs and clears them on account change', async () => {
  const panel = await readFile(new URL('./features/settings/components/ImageMediaSettings.tsx', import.meta.url), 'utf8')
  assert.match(panel, /controller\.run\('status'\)/)
  assert.equal(panel.match(/type="password"/g)?.length, 2)
  const submit = panel.slice(panel.indexOf('const submit'), panel.indexOf('return <SettingsGroup'))
  assert.doesNotMatch(submit, /setXorKey|setAesKeyHex/)
  assert.match(panel, /setManualOpen\(false\); setXorKey\(''\); setAesKeyHex\(''\)/)
  assert.match(panel, /return \(\) => controller\.dispose\(\)/)
  assert.match(panel, /result\.accountId === accountId/)
  assert.doesNotMatch(panel, /Native Vault|opaque|alpha-media:|IPC|packed_info_data|DLL/)
  for (const label of ['自动获取', '重新检测', '手动输入', '检测详情']) assert.ok(panel.includes(label))
})
