import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, it } from 'node:test'

import {
  computeN6fShellBindingDigest,
  prepareRuntimeEnvironment,
  readAsarHeaderSha256,
  resolveDesktopN6fEnvironment,
  runtimeEnvironment
} from './runtime-config.ts'
import { createHash } from 'node:crypto'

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

it('computes and validates N6f shell binding digests for packaged trust roots and ASAR headers', async () => {
  const root = await mkdtemp(join(tmpdir(), 'alpha-runtime-n6f-'))
  try {
    const resources = join(root, 'resources')
    const bin = join(resources, 'bin')
    await mkdir(bin, { recursive: true })
    const headerJson = JSON.stringify({ files: { 'package.json': { size: 2, offset: '0' } } })
    const headerBytes = Buffer.from(headerJson, 'utf8')
    const headerBuf = Buffer.alloc(8 + headerBytes.length)
    headerBuf.writeUInt32LE(headerBytes.length + 4, 0)
    headerBuf.writeUInt32LE(headerBytes.length, 4)
    headerBytes.copy(headerBuf, 8)
    const sizeBuf = Buffer.alloc(8)
    sizeBuf.writeUInt32LE(4, 0)
    sizeBuf.writeUInt32LE(headerBuf.length, 4)
    const asarPath = join(resources, 'app.asar')
    await writeFile(asarPath, Buffer.concat([sizeBuf, headerBuf, Buffer.from('{}')]))

    const comp = {
      schema: 'alpha.component-trust.v2',
      keys: {
        artifact: { kid: 'art-v1', sha256: 'a'.repeat(64) },
        delivery: { kid: 'del-v1', sha256: 'b'.repeat(64) }
      }
    }
    const lic = {
      schema: 'alpha.license-trust.v2',
      keys: {
        response: { kid: 'resp-v1', sha256: 'c'.repeat(64) },
        lease: { kid: 'lease-v1', sha256: 'd'.repeat(64) }
      }
    }
    await writeFile(join(bin, 'component-trust.json'), JSON.stringify(comp))
    await writeFile(join(bin, 'license-trust.json'), JSON.stringify(lic))

    const n6f = resolveDesktopN6fEnvironment({ resourcesRoot: resources, binRoot: bin, isPackaged: true })
    assert.match(n6f.ALPHA_N6F_SHELL_DIGEST_HEX!, /^[0-9a-f]{64}$/)
    assert.equal(n6f.ALPHA_N6F_EXPECTED_SHELL_DIGEST_HEX, n6f.ALPHA_N6F_SHELL_DIGEST_HEX)

    const env = runtimeEnvironment(root, join(root, 'host'), join(root, 'data'), { ALPHA_NATIVE_VAULT_KEY_PROVIDER: 'file' })
    await prepareRuntimeEnvironment(env, { resourcesRoot: resources, binRoot: bin, isPackaged: true })
    assert.equal(env.ALPHA_N6F_SHELL_DIGEST_HEX, n6f.ALPHA_N6F_SHELL_DIGEST_HEX)

    const expectedHeaderSha = createHash('sha256').update(headerBytes).digest('hex')
    assert.equal(readAsarHeaderSha256(asarPath), expectedHeaderSha)
    assert.notEqual(
      computeN6fShellBindingDigest(expectedHeaderSha, '1'.repeat(64), '2'.repeat(64)),
      n6f.ALPHA_N6F_SHELL_DIGEST_HEX
    )

    // Tampered license trust must fail closed
    await writeFile(join(bin, 'license-trust.json'), JSON.stringify({ schema: 'alpha.license-trust.v2', keys: {} }))
    assert.throws(
      () => resolveDesktopN6fEnvironment({ resourcesRoot: resources, binRoot: bin, isPackaged: true }),
      /AVM_TAMPER_SHELL_BINDING/
    )

    // Invalid explicit N6f env digest is rejected
    assert.throws(
      () => runtimeEnvironment(root, join(root, 'host'), join(root, 'data'), { ALPHA_N6F_SHELL_DIGEST_HEX: 'not-hex' }),
      /ALPHA_N6F_DIGEST_INVALID/
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('computes N6f shell binding digests for packaged runtime-payload layout without trust json files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'alpha-runtime-payload-n6f-'))
  try {
    const resources = join(root, 'resources')
    const payloadDir = join(resources, 'runtime-payload')
    const canonicalDir = join(payloadDir, 'canonical')
    await mkdir(canonicalDir, { recursive: true })

    const headerJson = JSON.stringify({ files: { 'package.json': { size: 2, offset: '0' } } })
    const headerBytes = Buffer.from(headerJson, 'utf8')
    const headerBuf = Buffer.alloc(8 + headerBytes.length)
    headerBuf.writeUInt32LE(headerBytes.length + 4, 0)
    headerBuf.writeUInt32LE(headerBytes.length, 4)
    headerBytes.copy(headerBuf, 8)
    const sizeBuf = Buffer.alloc(8)
    sizeBuf.writeUInt32LE(4, 0)
    sizeBuf.writeUInt32LE(headerBuf.length, 4)
    await writeFile(join(resources, 'app.asar'), Buffer.concat([sizeBuf, headerBuf, Buffer.from('{}')]))

    // Missing both trust layouts when packaged/app.asar present must fail closed
    assert.throws(
      () => resolveDesktopN6fEnvironment({ resourcesRoot: resources, isPackaged: true }),
      /AVM_TAMPER_SHELL_BINDING/
    )

    const encodePayload = (obj: unknown) => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url')
    const makeCaller = (releaseHash: string) => ({
      schema: 'weflow-lite.runtime-caller.v1',
      payload: encodePayload({ release: releaseHash, packaged: 'c'.repeat(64) }),
      signature: 'sig-caller-1'
    })
    const makeCanonical = (fileSha: string) => ({
      schema: 'weflow-lite.canonical-envelope.v1',
      payload: encodePayload({
        schema: 'weflow-lite.canonical-set.v1',
        files: [{ path: 'alpha-engine.exe', size: 123, sha256: fileSha }]
      }),
      signature: 'sig-canonical-1'
    })

    await writeFile(join(payloadDir, 'caller.json'), JSON.stringify(makeCaller('a'.repeat(64))))
    await writeFile(join(canonicalDir, 'canonical-set.json'), JSON.stringify(makeCanonical('b'.repeat(64))))
    await writeFile(join(canonicalDir, 'peer-state.dat.sealed'), Buffer.from('sealed-peer-manifest-v1'))

    const n6f1 = resolveDesktopN6fEnvironment({ resourcesRoot: resources, isPackaged: true })
    assert.match(n6f1.ALPHA_N6F_SHELL_DIGEST_HEX!, /^[0-9a-f]{64}$/)
    assert.equal(n6f1.ALPHA_N6F_EXPECTED_SHELL_DIGEST_HEX, n6f1.ALPHA_N6F_SHELL_DIGEST_HEX)

    // Mutating canonical-set.json changes digest
    await writeFile(join(canonicalDir, 'canonical-set.json'), JSON.stringify(makeCanonical('d'.repeat(64))))
    const n6f2 = resolveDesktopN6fEnvironment({ resourcesRoot: resources, isPackaged: true })
    assert.notEqual(n6f2.ALPHA_N6F_SHELL_DIGEST_HEX, n6f1.ALPHA_N6F_SHELL_DIGEST_HEX)

    // Mutating caller.json changes digest
    await writeFile(join(payloadDir, 'caller.json'), JSON.stringify(makeCaller('e'.repeat(64))))
    const n6f3 = resolveDesktopN6fEnvironment({ resourcesRoot: resources, isPackaged: true })
    assert.notEqual(n6f3.ALPHA_N6F_SHELL_DIGEST_HEX, n6f2.ALPHA_N6F_SHELL_DIGEST_HEX)

    // Corrupt JSON fails closed
    await writeFile(join(canonicalDir, 'canonical-set.json'), '{not-json')
    assert.throws(
      () => resolveDesktopN6fEnvironment({ resourcesRoot: resources, isPackaged: true }),
      /AVM_TAMPER_SHELL_BINDING/
    )

    // ASAR header reader restores process.noAsar across success and failure
    const proc = process as unknown as { noAsar?: boolean }
    const origNoAsar = proc.noAsar
    try {
      delete proc.noAsar
      readAsarHeaderSha256(join(resources, 'app.asar'))
      assert.equal(proc.noAsar, undefined)

      proc.noAsar = false
      await writeFile(join(resources, 'corrupt.asar'), Buffer.from('short'))
      assert.throws(
        () => readAsarHeaderSha256(join(resources, 'corrupt.asar')),
        /AVM_TAMPER_SHELL_BINDING/
      )
      assert.equal(proc.noAsar, false)
    } finally {
      if (origNoAsar === undefined) delete proc.noAsar
      else proc.noAsar = origNoAsar
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
