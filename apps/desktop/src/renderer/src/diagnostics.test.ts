import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { diagnose, errorCodeFromMessage, isKnownErrorCode, publicDiagnosticCode } from './diagnostics.ts'

describe('onboarding diagnostics catalog', () => {
  it('maps known codes to cause and single next action', () => {
    const diagnosis = diagnose('ACCOUNT_HANDLE_NOT_OPEN')
    assert.equal(diagnosis.title, '数据库尚未连接')
    assert.ok(diagnosis.cause.length > 0)
    assert.ok(diagnosis.action.startsWith('回到「连接微信」'))
    assert.equal(isKnownErrorCode('ACCOUNT_HANDLE_NOT_OPEN'), true)
  })

  it('falls back for unknown codes without leaking internals', () => {
    const diagnosis = diagnose('SOME_FUTURE_INTERNAL_CODE')
    assert.equal(diagnosis.title, '未收录的错误码')
    assert.ok(diagnosis.action.length > 0)
    assert.equal(isKnownErrorCode('SOME_FUTURE_INTERNAL_CODE'), false)
  })

  it('covers the pre-connect probe codes the environment step can surface', () => {
    for (const code of ['ENGINE_NOT_STARTED', 'ACCOUNT_HANDLE_CLOSED', 'ACCOUNT_NOT_SELECTED', 'ACCOUNT_NOT_READY', 'DATABASE_KEY_HEX_INVALID', 'ONBOARDING_PROBE_FAILED',
      'SOURCE_LAYOUT_NOT_FOUND', 'SOURCE_LINK_OR_DIRECTORY_INVALID', 'SOURCE_LINK_SKIPPED', 'SOURCE_PATH_REDIRECTED', 'SOURCE_DIRECTORY_CHANGED', 'SOURCE_DIRECTORY_UNREADABLE', 'SOURCE_PATH_INVALID', 'SOURCE_ROOT_TOO_BROAD',
      'LITE_RUNTIME_STARTUP_TIMEOUT', 'LITE_RUNTIME_COMPONENT_REJECTED']) {
      assert.equal(isKnownErrorCode(code), true, code)
    }
  })
})

describe('security runtime guard rejections', () => {
  it('explains the plain host rejection and each guard class the host names', () => {
    const plain = diagnose('Error: SECURITY_RUNTIME_POLICY_REJECTED')
    assert.equal(plain.title, '安全组件拒绝运行')
    for (const hint of ['系统时间', '过期', '旧版', '安全软件', '调试']) assert.ok(plain.cause.includes(hint), hint)
    for (const reason of ['EXPIRED', 'ROLLBACK', 'INTEGRITY', 'ANALYSIS', 'STATE', 'NOT_YET_EFFECTIVE']) {
      const code = `SECURITY_RUNTIME_POLICY_REJECTED_${reason}`
      assert.equal(isKnownErrorCode(code), true, code)
      assert.equal(publicDiagnosticCode(`Error: ${code}`), code)
      assert.notEqual(diagnose(code).title, plain.title, code)
    }
  })
})

describe('wrapped IPC error extraction', () => {
  it('public error details contain only bounded codes, never arbitrary IPC text', () => {
    assert.equal(publicDiagnosticCode('Error: ACCOUNT_KEY_REQUIRED'), 'ACCOUNT_KEY_REQUIRED')
    assert.equal(publicDiagnosticCode('read C:\\private\\account failed with credential=secret'), 'ONBOARDING_OPERATION_FAILED')
    assert.equal(publicDiagnosticCode('A'.repeat(97)), 'ONBOARDING_OPERATION_FAILED')
  })
  it('extracts the trailing code from Electron IPC rejection messages', () => {
    const wrapped = "Error invoking remote method 'weflow-lite:accounts:select': Error: ACCOUNT_HANDLE_NOT_OPEN"
    assert.equal(errorCodeFromMessage(wrapped), 'ACCOUNT_HANDLE_NOT_OPEN')
    assert.equal(isKnownErrorCode(wrapped), true)
    assert.equal(diagnose(wrapped).title, '数据库尚未连接')
  })

  it('leaves bare non-code strings untouched', () => {
    assert.equal(errorCodeFromMessage('plain message'), 'plain message')
  })
})

describe('engine gate codes', () => {
  it('explains the locked-account gate and points back to the key input', () => {
    const diagnosis = diagnose('ACCOUNT_KEY_REQUIRED')
    assert.equal(diagnosis.title, '数据库密钥未导入')
    assert.ok(diagnosis.action.includes('验证并连接'))
    for (const code of ['ACCOUNT_SOURCE_MISSING', 'ACCOUNT_SOURCE_UNAVAILABLE', 'ACCOUNT_SOURCE_ACCESS_DENIED', 'KEY_WORKER_BINARY_MISSING', 'NATIVE_VAULT_SEAL_FAILED', 'NATIVE_WECHAT_CAPTURE_TARGET_NOT_FOUND', 'NATIVE_WECHAT_CAPTURE_TARGET_AMBIGUOUS', 'NATIVE_WECHAT_CAPTURE_TARGET_ACCESS_DENIED', 'DATABASE_KEY_TARGET_INVALID', 'ACCOUNT_SCHEMA_PROBE_REQUIRED', 'ACCOUNT_SCHEMA_PROBE_FAILED', 'ACCOUNT_DISABLED', 'ACCOUNT_NATIVE_OPEN_FAILED', 'ACCOUNT_NATIVE_OPEN_KEY_REJECTED', 'ACCOUNT_NATIVE_OPEN_SOURCE_BUSY', 'ACCOUNT_NATIVE_OPEN_SOURCE_UNREADABLE', 'ACCOUNT_NATIVE_OPEN_SOURCE_UNAVAILABLE', 'ACCOUNT_NATIVE_OPEN_SOURCE_CHANGED', 'ACCOUNT_NATIVE_OPEN_BACKEND_UNAVAILABLE', 'ACCOUNT_NATIVE_OPEN_SCHEMA_UNSUPPORTED', 'ACCOUNT_NATIVE_OPEN_VAULT_UNAVAILABLE', 'KEY_PROVIDER_AUTH_FAILED', 'ACCOUNT_SOURCE_IDENTITY_INVALID', 'DATABASE_KEY_CHECK_FAILED']) {
      assert.equal(isKnownErrorCode(code), true, code)
    }
  })
})
