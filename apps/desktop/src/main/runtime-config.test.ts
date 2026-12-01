import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, it } from 'node:test'

import {
  prepareRuntimeEnvironment,
  runtimeEnvironment
} from './runtime-config.ts'

describe('private runtime configuration', () => {
  it('pins the artifact root passed to Engine without changing explicit overrides', () => {
    const root = resolve('artifact-config-fixture')
    const host = resolve(root, 'alpha-native-host.exe')
    assert.equal(runtimeEnvironment(root, host, root, {}).ALPHA_ARTIFACT_DIR, resolve(root, 'artifacts'))
    const registry = resolve(root, 'registry', 'accounts.sqlite3')
    assert.equal(runtimeEnvironment(root, host, root, { ALPHA_ACCOUNT_REGISTRY_PATH: registry }).ALPHA_ARTIFACT_DIR, resolve(root, 'registry', 'artifacts'))
    const custom = resolve(root, 'custom')
    assert.equal(runtimeEnvironment(root, host, root, { ALPHA_ACCOUNT_REGISTRY_PATH: registry, ALPHA_ARTIFACT_DIR: custom }).ALPHA_ARTIFACT_DIR, custom)
    assert.throws(() => runtimeEnvironment(root, host, root, { ALPHA_ARTIFACT_DIR: '../other' }), /MUST_BE_ABSOLUTE/)
    assert.throws(() => runtimeEnvironment(root, host, root, { ALPHA_ARTIFACT_DIR: '' }), /MUST_BE_ABSOLUTE/)
    assert.throws(() => runtimeEnvironment(root, host, root, { ALPHA_FFMPEG_PATH: 'ffmpeg.exe' }), /ALPHA_FFMPEG_PATH_MUST_BE_ABSOLUTE/)
    assert.equal(runtimeEnvironment(root, host, root, { ALPHA_ACCOUNT_REGISTRY_PATH: 'relative.db' }).ALPHA_ARTIFACT_DIR, undefined)
  })

  it('configures an explicit lazy file root without creating it during hello preparation', async () => {
    const root = await mkdtemp(join(tmpdir(), 'alpha-runtime-config-'))
    try {
      const workspace = resolve(root, 'workspace')
      const host = resolve(root, 'alpha-native-host.exe')
      const userData = resolve(root, 'user-data')
      const environment = runtimeEnvironment(workspace, host, userData, { ALPHA_NATIVE_VAULT_KEY_PROVIDER: 'file' })
      assert.equal(environment.ALPHA_NATIVE_HOST_PATH, host)
      assert.equal(environment.ALPHA_DATA_DIR, userData)
      assert.equal(environment.ALPHA_KEY_ROUTING, '1')
      assert.equal(environment.ALPHA_MEDIA_CACHE_ROOT, resolve(userData, 'media-cache'))
      assert.equal(environment.ALPHA_WCDB_SNAPSHOT_ROOT, resolve(userData, 'snapshots'))
      assert.equal(environment.ALPHA_NATIVE_VAULT_DIR, resolve(userData, 'vault'))
      assert.equal(environment.ALPHA_NATIVE_VAULT_KEY_PROVIDER, 'file')
      await prepareRuntimeEnvironment(environment)
      const installationId = environment.ALPHA_LICENSE_INSTALLATION_ID!
      assert.match(installationId, /^[0-9a-f-]{36}$/)
      assert.equal(
        (await readFile(resolve(userData, 'installation-id.v1'), 'utf8')).trim(),
        installationId
      )
      const restarted = runtimeEnvironment(workspace, host, userData, { ALPHA_NATIVE_VAULT_KEY_PROVIDER: 'file' })
      await prepareRuntimeEnvironment(restarted)
      assert.equal(restarted.ALPHA_LICENSE_INSTALLATION_ID, installationId)
      const keyPath = environment.ALPHA_NATIVE_VAULT_ROOT_KEY_FILE!
      assert.equal(keyPath, resolve(userData, 'vault', 'vault-root.key'))
      assert.equal(existsSync(keyPath), false)
      await writeFile(keyPath, Buffer.alloc(32, 0x41), { mode: 0o600 })
      await prepareRuntimeEnvironment(environment)
      assert.deepEqual(await readFile(keyPath), Buffer.alloc(32, 0x41))
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('rejects relative privileged paths and leaves root-key validation to the private owner', async () => {
    const root = await mkdtemp(join(tmpdir(), 'alpha-runtime-invalid-'))
    try {
      assert.throws(
        () => runtimeEnvironment(root, resolve(root, 'host'), resolve(root, 'data'), {
          ALPHA_WCDB_LIBRARY_PATH: 'relative/wcdb_api.dll'
        }),
        /MUST_BE_ABSOLUTE/
      )
      const invalidInstallation = runtimeEnvironment(root, resolve(root, 'host'), resolve(root, 'invalid-installation'), {
        ALPHA_LICENSE_INSTALLATION_ID: 'not-a-uuid'
      })
      await assert.rejects(
        prepareRuntimeEnvironment(invalidInstallation),
        /ALPHA_LICENSE_INSTALLATION_ID_INVALID/
      )
      const environment = runtimeEnvironment(root, resolve(root, 'host'), resolve(root, 'data'), { ALPHA_NATIVE_VAULT_KEY_PROVIDER: 'file' })
      const keyPath = environment.ALPHA_NATIVE_VAULT_ROOT_KEY_FILE!
      await prepareRuntimeEnvironment(environment)
      await writeFile(keyPath, Buffer.alloc(31))
      await prepareRuntimeEnvironment(environment)
      assert.equal((await readFile(keyPath)).length, 31)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('returns typed provider, confinement, conflict and legacy migration errors', async () => {
    const root = await mkdtemp(join(tmpdir(), 'alpha-runtime-vault-provider-'))
    try {
      const userData = resolve(root, 'user-data')
      const base = runtimeEnvironment(root, resolve(root, 'host'), userData, { ALPHA_NATIVE_VAULT_KEY_PROVIDER: 'file' })
      await assert.rejects(
        prepareRuntimeEnvironment({ ...base, ALPHA_NATIVE_VAULT_KEY_PROVIDER: 'unknown' }),
        /NATIVE_VAULT_KEY_PROVIDER_INVALID/
      )
      await assert.rejects(
        prepareRuntimeEnvironment({
          ...base,
          ALPHA_NATIVE_VAULT_ROOT_KEY_FILE: resolve(root, 'outside.key')
        }),
        /OUTSIDE_USER_DATA/
      )
      await assert.rejects(
        prepareRuntimeEnvironment({
          ...base,
          ALPHA_NATIVE_VAULT_WINDOWS_HELLO_KEY_NAME: 'conflict'
        }),
        /NATIVE_VAULT_KEY_CONFIGURATION_CONFLICT/
      )

      const dpapi: NodeJS.ProcessEnv = { ...base, ALPHA_NATIVE_VAULT_KEY_PROVIDER: 'dpapi' }
      delete dpapi.ALPHA_NATIVE_VAULT_ROOT_KEY_FILE
      await prepareRuntimeEnvironment({ ...dpapi })
      for (const conflict of ['ALPHA_NATIVE_VAULT_ROOT_KEY_FILE', 'ALPHA_NATIVE_VAULT_WINDOWS_HELLO_ENVELOPE', 'ALPHA_NATIVE_VAULT_WINDOWS_HELLO_KEY_NAME']) {
        await assert.rejects(
          prepareRuntimeEnvironment({ ...dpapi, [conflict]: resolve(userData, 'vault', 'configured') }),
          /NATIVE_VAULT_KEY_CONFIGURATION_CONFLICT/
        )
      }

      await mkdir(dpapi.ALPHA_NATIVE_VAULT_DIR!, { recursive: true })
      await writeFile(resolve(dpapi.ALPHA_NATIVE_VAULT_DIR!, 'ticket.key'), Buffer.alloc(32))
      await assert.rejects(
        prepareRuntimeEnvironment(dpapi),
        /NATIVE_VAULT_KEY_MIGRATION_REQUIRED/
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

it('preserves an explicit WCDB provider without substitution', () => {
  const root = resolve('fixture-root')
  for (const filename of ['wcdb_api.dll', 'custom-readonly.dll', 'missing-explicit-provider.dll']) {
    const override = join(root, filename)
    const environment = runtimeEnvironment(root, join(root, 'host'), join(root, 'data'), {
      ALPHA_WCDB_LIBRARY_PATH: override
    })
    assert.equal(environment.ALPHA_WCDB_LIBRARY_PATH, override)
  }
})
