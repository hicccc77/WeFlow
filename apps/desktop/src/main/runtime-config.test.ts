import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, it } from 'node:test'

import {
  configurePackagedWorkerEnvironment,
  packagedAgentHostPath,
  packagedComponentBrokerPath,
  packagedFfmpegPath,
  packagedProtectionRuntimeMaterializerPath,
  packagedXkeyCapability,
  packagedNativeLibraryPath,
  packagedWcdbLibraryPath,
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
      assert.throws(
        () => runtimeEnvironment(root, resolve(root, 'host'), resolve(root, 'data'), {
          ALPHA_WXPROTO_HOST_PATH: 'relative/wxproto-host.exe'
        }),
        /ALPHA_WXPROTO_HOST_PATH_MUST_BE_ABSOLUTE/
      )
      assert.throws(
        () => runtimeEnvironment(root, resolve(root, 'host'), resolve(root, 'data'), {
          ALPHA_COMPONENT_BROKER_PATH: 'relative/alpha-component-broker.exe'
        }),
        /ALPHA_COMPONENT_BROKER_PATH_MUST_BE_ABSOLUTE/
      )
      assert.throws(
        () => runtimeEnvironment(root, resolve(root, 'host'), resolve(root, 'data'), {
          ALPHA_PROTECTION_RUNTIME_MATERIALIZER_PATH: 'relative/alpha-protection-runtime-materializer.exe'
        }),
        /ALPHA_PROTECTION_RUNTIME_MATERIALIZER_PATH_MUST_BE_ABSOLUTE/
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
      assert.equal((await readFile(keyPath)).length, 31) // Public shell never reads or repairs root bytes.
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('honors the packaged target capability instead of inferring a five-target build from Xkey', async () => {
    const root = await mkdtemp(join(tmpdir(), 'alpha-runtime-xkey-'))
    try {
      await mkdir(join(root, 'bin'), { recursive: true })
      const helper = join(root, 'bin', process.platform === 'win32' ? 'alpha_xkey_helper.exe' : 'alpha_xkey_helper')
      await writeFile(helper, 'fixture')
      // Windows DB acquisition additionally requires the in-process provider.
      if (process.platform === 'win32') await writeFile(join(root, 'bin', 'alpha_xkey.dll'), 'fixture')
      const platform = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : process.platform
      const architecture = process.arch === 'x64' ? 'x64' : process.arch === 'arm64' ? 'arm64' : process.arch
      await writeFile(join(root, 'target-capabilities.json'), JSON.stringify({
        targets: {
          [`${platform}-${architecture}`]: { alphaXkey: 'unavailable', automaticKeyAcquisition: 'unavailable' }
        }
      }))
      assert.equal(packagedXkeyCapability(root), 'unavailable')
      await writeFile(join(root, 'target-capabilities.json'), JSON.stringify({
        targets: {
          [`${platform}-${architecture}`]: { alphaXkey: 'included', automaticKeyAcquisition: 'included' }
        }
      }))
      assert.equal(packagedXkeyCapability(root), 'available')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('binds every packaged feature adapter without starting duplicate workers', async () => {
    const root = await mkdtemp(join(tmpdir(), 'alpha-runtime-workers-'))
    try {
      const executable = resolve(root, process.platform === 'win32' ? 'electron.exe' : 'electron')
      const environment = runtimeEnvironment(root, resolve(root, 'host'), resolve(root, 'user-data'), {
        ALPHA_WORKER_SUPERVISOR: '1',
        ALPHA_MESSAGE_ROUTING: '0',
        ALPHA_BIZ_ROUTING: '0',
        ALPHA_WXPROTO_HOST_PATH: resolve(root, process.platform === 'win32' ? 'wxproto-host.exe' : 'wxproto-host'),
        ALPHA_BIZ_WORKER_PATH: resolve(root, 'inherited-biz-host'),
        ALPHA_MESSAGE_WORKER_PATH: resolve(root, 'inherited-message-host'),
        ALPHA_FFMPEG_PATH: resolve(root, 'inherited-ffmpeg')
      })
      configurePackagedWorkerEnvironment(environment, root, executable)
      // The shipped ffmpeg-static binary sits beside the workers in bin/.
      assert.equal(environment.ALPHA_FFMPEG_PATH, packagedFfmpegPath(root))
      assert.equal(packagedFfmpegPath(root), join(root, 'bin', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'))
      assert.equal(environment.ALPHA_BIZ_WORKER_PATH, undefined)
      assert.equal(environment.ALPHA_MESSAGE_WORKER_PATH, undefined)
      assert.equal(environment.ALPHA_AGENT_HOST_PATH, packagedAgentHostPath(root))
      assert.equal(environment.ALPHA_AGENT_HOST_NODE, executable)
      assert.equal(environment.ALPHA_WORKER_SUPERVISOR, '0')
      assert.equal(environment.ALPHA_MESSAGE_ROUTING, '1')
      assert.equal(environment.ALPHA_BIZ_ROUTING, '1')
      assert.equal(environment.ALPHA_WXPROTO_HOST_PATH, undefined)
      assert.equal(environment.ELECTRON_RUN_AS_NODE, '1')
      if (process.platform === 'win32' && process.arch === 'x64') {
        assert.equal(environment.ALPHA_COMPONENT_BROKER_PATH, packagedComponentBrokerPath(root))
        assert.equal(
          environment.ALPHA_PROTECTION_RUNTIME_MATERIALIZER_PATH,
          undefined
        )
        assert.equal(environment.ALPHA_WXPROTO_COMPONENT_ROUTING, '1')
        // The packaged Vault root never sits behind a Windows Hello prompt.
        assert.equal(environment.ALPHA_NATIVE_VAULT_KEY_PROVIDER, 'dpapi')
        assert.equal(environment.ALPHA_NATIVE_VAULT_WINDOWS_HELLO_ENVELOPE, undefined)
        assert.equal(environment.ALPHA_NATIVE_VAULT_WINDOWS_HELLO_KEY_NAME, undefined)
        assert.equal(environment.ALPHA_NATIVE_VAULT_WINDOWS_HELLO_PROMPT, undefined)
        assert.equal(environment.ALPHA_NATIVE_VAULT_ROOT_KEY_FILE, undefined)
        assert.equal(environment.ALPHA_NATIVE_VAULT_TICKET_KEY_FILE, undefined)
        await prepareRuntimeEnvironment(environment)
      } else {
        assert.equal(environment.ALPHA_COMPONENT_BROKER_PATH, undefined)
        assert.equal(environment.ALPHA_PROTECTION_RUNTIME_MATERIALIZER_PATH, undefined)
        assert.equal(environment.ALPHA_WXPROTO_COMPONENT_ROUTING, undefined)
        assert.equal(environment.ALPHA_NATIVE_VAULT_KEY_PROVIDER, 'file')
      }
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('ignores a self-consistent attacker key, matching manifest and inherited signing routes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'alpha-substituted-trust-'))
    try {
      const bin = join(root, 'bin')
      await mkdir(bin)
      const bytes = Buffer.alloc(32, 0x73)
      const sha256 = createHash('sha256').update(bytes).digest('hex')
      const file = 'alpha-license-lease.ed25519.pub'
      await writeFile(join(bin, file), bytes)
      await writeFile(join(bin, 'license-trust.json'), JSON.stringify({
        schema: 'alpha.license-trust.v2', target: 'windows-x64',
        keys: { lease: { kid: 'foreign', purpose: 'lease_jws', algorithm: 'Ed25519', file, sha256 } }
      }))
      // Malformed files also cannot prevent the offline activation page opening.
      await writeFile(join(bin, 'component-trust.json'), '{')
      await writeFile(join(bin, 'runtime-endpoints.json'), '{')
      const environment = runtimeEnvironment(root, join(bin, 'host'), join(root, 'data'), {})
      const inherited = ['ALPHA_LICENSE_V2_LEASE_SIGNING_PUBLIC_KEY_FILE', 'alpha_component_artifact_signing_kid',
        'ALPHA_COMPONENT_TRUST_FILE', 'ALPHA_LICENSE_BASE_URL', 'ALPHA_LICENSE_V2_RESPONSE_SIGNING_PUBLIC_KEY_B64']
      for (const name of inherited) environment[name] = 'foreign'
      configurePackagedWorkerEnvironment(environment, root)
      for (const name of inherited) assert.equal(environment[name], undefined)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('requires absolute packaged runtime roots', () => {
    assert.throws(
      () => configurePackagedWorkerEnvironment({}, 'relative/resources', process.execPath),
      /RESOURCES_PATH_MUST_BE_ABSOLUTE/
    )
    assert.throws(
      () => configurePackagedWorkerEnvironment({}, resolve('resources'), 'electron'),
      /ALPHA_AGENT_HOST_NODE_MUST_BE_ABSOLUTE/
    )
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

      if (process.platform === 'win32' && process.arch === 'x64') {
        configurePackagedWorkerEnvironment(base, resolve(root, 'resources'), process.execPath)
        await mkdir(base.ALPHA_NATIVE_VAULT_DIR!, { recursive: true })
        await writeFile(resolve(base.ALPHA_NATIVE_VAULT_DIR!, 'ticket.key'), Buffer.alloc(32))
        await assert.rejects(
          prepareRuntimeEnvironment(base),
          /NATIVE_VAULT_KEY_MIGRATION_REQUIRED/
        )
      }
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

for (const [platform, filename] of [
  ['win32', 'alpha_sqlcipher_readonly.dll'],
  ['darwin', 'libalpha_sqlcipher_readonly.dylib'],
  ['linux', 'libalpha_sqlcipher_readonly.so']
] as const) {
  it(`defaults the ${platform} packaged native entry to the production readonly provider`, () => {
    const resources = resolve('fixture-resources')
    assert.equal(packagedWcdbLibraryPath(resources, platform), join(resources, 'native', 'wcdb', filename))
  })
}

for (const [platform, native, readonly] of [
  ['win32', 'alpha_native.dll', 'alpha_sqlcipher_readonly.dll'],
  ['darwin', 'libalpha_native.dylib', 'libalpha_sqlcipher_readonly.dylib'],
  ['linux', 'libalpha_native.so', 'libalpha_sqlcipher_readonly.so']
] as const) {
  it(`loads the ${platform} libraries from the signed joint set directory`, async () => {
    const resources = await mkdtemp(join(tmpdir(), 'alpha-flat-runtime-'))
    try {
      await mkdir(join(resources, 'bin'))
      await writeFile(join(resources, 'bin', 'protection-set.json'), '{}')
      assert.equal(packagedNativeLibraryPath(resources, platform), join(resources, 'bin', native))
      assert.equal(packagedWcdbLibraryPath(resources, platform), join(resources, 'bin', readonly))
    } finally { await rm(resources, { recursive: true, force: true }) }
  })
}
it('preserves an explicit WCDB provider including a legacy provider without substitution', () => {
  const root = resolve('fixture-root')
  for (const filename of ['wcdb_api.dll', 'custom-readonly.dll', 'missing-explicit-provider.dll']) {
    const override = join(root, filename)
    const environment = runtimeEnvironment(root, join(root, 'host'), join(root, 'data'), {
      ALPHA_WCDB_LIBRARY_PATH: override
    })
    assert.equal(environment.ALPHA_WCDB_LIBRARY_PATH, override)
  }
})
