import { diagnosticNumber } from '../shared/diagnostic-number.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { developmentEnginePath, engineErrorLineCode, engineExitCode, engineExitDiagnostic, engineSpawnFailureCode, LITE_RUNTIME_STARTUP_BUDGET_MS, packagedHostEnvironment, recoverableRuntimeSetup, retryRuntimeFileAccess, runtimeFailureCode, runtimeFileFailureCode, runtimePreparationCode, runtimeStartupError } from './runtime-startup.ts'
import { diagnosticEvent } from './diagnostic-event.ts'
import { isProtectionFailure, JOINT_PROTECTION_ERROR } from './joint-protection.ts'

test('unexpected Engine exits keep bounded process evidence; requested stops remain ordinary', () => {
  assert.deepEqual(diagnosticEvent(engineExitDiagnostic(null, 'SIGABRT', true, false)), {
    module: 'engine', operation: 'lifecycle', outcome: 'failed', code: diagnosticNumber('ENGINE_CRASHED'), stage: 'shutdown', processSignal: 'SIGABRT'
  })
  assert.equal(diagnosticEvent(engineExitDiagnostic(1, null, false, false))?.exitCode, 1)
  assert.deepEqual(diagnosticEvent(engineExitDiagnostic(0, null, true, true)), {
    module: 'engine', operation: 'lifecycle', outcome: 'stopped', stage: 'shutdown', exitCode: 0
  })
  assert.equal(diagnosticEvent(engineExitDiagnostic(null, 'private error text', true, false))?.processSignal, undefined)
})

test('early Engine exit retains the complete closed error code and exit stage', () => {
  const cause = engineErrorLineCode('warning\r\nError: ACCOUNT_NATIVE_OPEN_FAILED\r\n')
  assert.equal(cause, 'ACCOUNT_NATIVE_OPEN_FAILED')
  assert.equal(engineErrorLineCode('Error: ACCOUNT_NATIVE_OPEN_FAILED extra detail\n'), undefined)
  assert.equal(engineErrorLineCode('Error: UNREGISTERED_CUSTOM_CODE\n'), undefined)
  assert.deepEqual(diagnosticEvent(engineExitDiagnostic(1, null, false, false, cause)), {
    module: 'engine', operation: 'lifecycle', outcome: 'failed', stage: 'startup',
    code: diagnosticNumber('ACCOUNT_NATIVE_OPEN_FAILED'), exitCode: 1
  })
  assert.equal(engineExitDiagnostic(1, null, true, false, cause).code, 'ENGINE_EXITED')
  // Marking the cleanup as requested after a startup denial retains its cause.
  assert.equal(engineExitDiagnostic(1, null, false, true, cause).code, cause)
})

test('known setup errors keep the UI available while integrity and transport failures stay terminal', () => {
  for (const code of ['NATIVE_VAULT_KEY_PROVIDER_INVALID', 'RUNTIME_DATA_DIR_FULL', 'RUNTIME_DATA_DIR_UNWRITABLE', 'LITE_RUNTIME_STARTUP_TIMEOUT']) assert.ok(recoverableRuntimeSetup(code))
  for (const code of [undefined, JOINT_PROTECTION_ERROR, 'ENGINE_TRANSPORT_EOF', 'OTHER']) assert.equal(recoverableRuntimeSetup(code), false)
})

test('Lite startup watchdog leaves time for slow protected runtime preflight', () => {
  assert.equal(LITE_RUNTIME_STARTUP_BUDGET_MS, 45 * 60 * 1000)
})

test('missing and inaccessible runtime files keep distinct support codes without guessing a security vendor', () => {
  const missing = runtimeFileFailureCode({ code: 'ENOENT' })
  const blocked = runtimeFileFailureCode({ systemCode: 'EACCES' })
  assert.equal(missing, 'LITE_RUNTIME_FILE_MISSING')
  assert.equal(blocked, 'LITE_RUNTIME_FILE_ACCESS_BLOCKED')
  assert.equal(runtimeFileFailureCode({ code: 'EPERM' }), blocked)
  assert.equal(runtimeFileFailureCode({ code: 'UNKNOWN', message: 'arbitrary scanner text' }), undefined)
  assert.equal(isProtectionFailure(missing!), false)
  assert.equal(isProtectionFailure(blocked!), false)
  assert.ok(recoverableRuntimeSetup(missing))
  assert.ok(recoverableRuntimeSetup(blocked))
})

test('a temporary sharing error is retried while an integrity refusal is final', async () => {
  let attempts = 0
  assert.equal(await retryRuntimeFileAccess(async () => {
    if (++attempts === 1) throw Object.assign(Error('sharing violation'), { code: 'EBUSY' })
    return 'verified'
  }), 'verified')
  assert.equal(attempts, 2)
  attempts = 0
  await assert.rejects(retryRuntimeFileAccess(async () => {
    attempts++
    throw Error('LITE_RUNTIME_COMPONENT_REJECTED')
  }), /LITE_RUNTIME_COMPONENT_REJECTED/)
  assert.equal(attempts, 1)
})

test('development runtime respects its explicit peer engine without relative path fallback', () => {
  const fallback = join(tmpdir(), 'alpha-engine.exe'), selected = join(tmpdir(), 'signed-bundle', 'alpha-engine.exe')
  assert.equal(developmentEnginePath(fallback), fallback)
  assert.equal(developmentEnginePath(fallback, selected), selected)
  assert.throws(() => developmentEnginePath(fallback, 'relative/alpha-engine.exe'), /MUST_BE_ABSOLUTE/)
  assert.throws(() => developmentEnginePath(fallback, ''), /MUST_BE_ABSOLUTE/)
})

test('missing private hosts are diagnosed before asking for an account key', () => {
  const root = mkdtempSync(join(tmpdir(), 'alpha-startup-'))
  try {
    const engine = join(root, 'engine'), security = join(root, 'security'), data = join(root, 'data')
    const env = { ALPHA_SECURITY_HOST_PATH: security, ALPHA_DATA_HOST_PATH: data }
    assert.equal(runtimeStartupError(engine, env), 'ENGINE_NOT_INSTALLED')
    writeFileSync(engine, 'fixture'); assert.equal(runtimeStartupError(engine, env), 'SECURITY_HOST_NOT_INSTALLED')
    writeFileSync(security, 'fixture'); assert.equal(runtimeStartupError(engine, env), 'DATA_HOST_NOT_INSTALLED')
    writeFileSync(data, 'fixture'); assert.equal(runtimeStartupError(engine, env), undefined)
    assert.equal(runtimeStartupError(root, env), 'ENGINE_NOT_INSTALLED')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('startup diagnostics retain only recognized codes and never private exception text', () => {
  assert.equal(runtimeFailureCode('Error: SECURITY_HOST_START_FAILED; C:\\private\\file'), 'SECURITY_HOST_START_FAILED')
  assert.equal(runtimeFailureCode('Error: SECURITY_HOST_PIPE_INVALID'), 'SECURITY_HOST_PIPE_INVALID')
  assert.equal(runtimeFailureCode('C:\\private\\key.bin arbitrary failure'), undefined)
})

test('an Engine that stops before its hello is named by its own code or its exit status', () => {
  assert.equal(engineErrorLineCode(' INFO alpha-engine starting\nError: NATIVE_HOST_START_FAILED\n'), 'NATIVE_HOST_START_FAILED')
  assert.equal(engineErrorLineCode('Error: failed to open C:\\Users\\me\\registry.sqlite3\n'), undefined)
  assert.equal(engineErrorLineCode('Error: account state rejected: ACCOUNT_NATIVE_OPEN_FAILED\n'), 'ACCOUNT_NATIVE_OPEN_FAILED')
  assert.equal(engineErrorLineCode('Error: account state rejected: ACCOUNT_KEY_REQUIRED\n'), 'ACCOUNT_KEY_REQUIRED')
  assert.equal(engineErrorLineCode('Error: account state rejected: ACCOUNT_NATIVE_OPEN_FAILED C:\\private\\file\n'), undefined)
  assert.equal(engineExitCode(3221225781, null), 'ENGINE_RUNTIME_LIBRARY_MISSING')
  assert.equal(engineExitCode(-1073741515, null), 'ENGINE_RUNTIME_LIBRARY_MISSING')
  assert.equal(engineExitCode(0xC000007B, null), 'ENGINE_BINARY_INVALID')
  assert.equal(engineExitCode(0xC0000005, null), 'ENGINE_CRASHED')
  assert.equal(engineExitCode(null, 'SIGSEGV'), 'ENGINE_CRASHED')
  assert.equal(engineExitCode(1, null), 'ENGINE_EXITED')
  assert.equal(engineSpawnFailureCode(Object.assign(new Error('spawn x ENOENT'), { code: 'ENOENT' })), 'ENGINE_NOT_INSTALLED')
  assert.equal(engineSpawnFailureCode(Object.assign(new Error('spawn x EPERM'), { code: 'EPERM' })), 'ENGINE_SPAWN_FAILED')
  assert.equal(runtimePreparationCode(new Error('NATIVE_VAULT_KEY_PROVIDER_INVALID')), 'NATIVE_VAULT_KEY_PROVIDER_INVALID')
  assert.equal(runtimePreparationCode(Object.assign(new Error("EPERM: mkdir 'C:\\Users\\me'"), { code: 'EPERM' })), 'RUNTIME_DATA_DIR_UNWRITABLE')
  assert.equal(runtimePreparationCode(Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' })), 'RUNTIME_DATA_DIR_FULL')
  assert.equal(runtimePreparationCode(new Error('something with C:\\path')), 'RUNTIME_DATA_DIR_PREPARE_FAILED')
})

test('packaged hosts ignore stale development paths before validating or starting them', () => {
  const root = mkdtempSync(join(tmpdir(), 'alpha-packaged-startup-'))
  try {
    const engine = join(root, 'engine'), data = join(root, 'alpha-data-host.exe')
    const environment = packagedHostEnvironment(data, { ALPHA_DATA_HOST_PATH: 'relative-old-host', ALPHA_SECURITY_HOST_PATH: 'missing-host', KEEP: 'value' })
    assert.equal(environment.ALPHA_DATA_HOST_PATH, data)
    assert.equal(environment.KEEP, 'value')
    writeFileSync(engine, 'fixture'); writeFileSync(data, 'fixture'); writeFileSync(environment.ALPHA_SECURITY_HOST_PATH!, 'fixture')
    assert.equal(runtimeStartupError(engine, environment), undefined)
  } finally { rmSync(root, { recursive: true, force: true }) }
})
