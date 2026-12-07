import { createHash, randomUUID } from 'node:crypto'
import { closeSync, existsSync, lstatSync, openSync, readFileSync, readSync } from 'node:fs'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'

/**
 * Resolve the private child-process environment once at the Electron Main
 * boundary.  Native paths are deliberately passed as absolute values so a
 * different working directory cannot silently select a sibling DLL.
 */
export function runtimeEnvironment(
  workspace: string,
  nativeHost: string,
  userData: string,
  inherited: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv {
  const binary = nativeHost
    ? (name: string) => resolve(dirname(nativeHost), name + (process.platform === 'win32' ? '.exe' : ''))
    : undefined
  const environment: NodeJS.ProcessEnv = {
    ...inherited,
    ...(inherited.ALPHA_NATIVE_HOST_PATH ?? (nativeHost || undefined)
      ? { ALPHA_NATIVE_HOST_PATH: inherited.ALPHA_NATIVE_HOST_PATH ?? nativeHost } : {}),
    ...(inherited.ALPHA_DATA_HOST_PATH ?? (nativeHost || undefined)
      ? { ALPHA_DATA_HOST_PATH: inherited.ALPHA_DATA_HOST_PATH ?? nativeHost } : {}),
    ...(inherited.ALPHA_SECURITY_HOST_PATH ?? binary?.('alpha-security-host')
      ? { ALPHA_SECURITY_HOST_PATH: inherited.ALPHA_SECURITY_HOST_PATH ?? binary!('alpha-security-host') } : {}),
    ...(inherited.ALPHA_KEY_WORKER_PATH ?? binary?.('alpha-key-worker')
      ? { ALPHA_KEY_WORKER_PATH: inherited.ALPHA_KEY_WORKER_PATH ?? binary!('alpha-key-worker') } : {}),
    ALPHA_DATA_DIR: userData,
    ALPHA_KEY_ROUTING: '1',
    ALPHA_MEDIA_CACHE_ROOT: inherited.ALPHA_MEDIA_CACHE_ROOT ?? resolve(userData, 'media-cache')
  }

  setAbsoluteIfPresent(environment, 'ALPHA_NATIVE_LIBRARY_PATH')
  setAbsoluteIfPresent(environment, 'ALPHA_DATA_HOST_PATH')
  setAbsoluteIfPresent(environment, 'ALPHA_SECURITY_HOST_PATH')
  // Pin the same default used by Engine so Main never guesses a reveal root later.
  // Reject an explicit empty override rather than silently choosing a different directory.
  if (environment.ALPHA_ARTIFACT_DIR === '') throw new Error('ALPHA_ARTIFACT_DIR_MUST_BE_ABSOLUTE')
  if (environment.ALPHA_ARTIFACT_DIR === undefined) {
    const registry = environment.ALPHA_ACCOUNT_REGISTRY_PATH
    if (!registry) environment.ALPHA_ARTIFACT_DIR = resolve(userData, 'artifacts')
    else if (isAbsolute(registry)) environment.ALPHA_ARTIFACT_DIR = resolve(dirname(registry), 'artifacts')
  }
  setAbsoluteIfPresent(environment, 'ALPHA_ARTIFACT_DIR')
  setAbsoluteIfPresent(environment, 'ALPHA_WCDB_LIBRARY_PATH')
  setAbsoluteIfPresent(environment, 'ALPHA_WCDB_SNAPSHOT_ROOT')
  setAbsoluteIfPresent(environment, 'ALPHA_XKEY_HELPER_PATH')
  setAbsoluteIfPresent(environment, 'ALPHA_KEY_WORKER_PATH')
  setAbsoluteIfPresent(environment, 'ALPHA_XKEY_LEGACY_LIBRARY_PATH')
  setAbsoluteIfPresent(environment, 'ALPHA_XKEY_LEGACY_HELPER_PATH')
  setAbsoluteIfPresent(environment, 'ALPHA_NATIVE_VAULT_DIR')
  setAbsoluteIfPresent(environment, 'ALPHA_NATIVE_VAULT_ROOT_KEY_FILE')
  setAbsoluteIfPresent(environment, 'ALPHA_NATIVE_VAULT_TICKET_KEY_FILE')
  setAbsoluteIfPresent(environment, 'ALPHA_NATIVE_VAULT_STORAGE_KEY_FILE')
  setAbsoluteIfPresent(environment, 'ALPHA_NATIVE_VAULT_WINDOWS_HELLO_ENVELOPE')
  setAbsoluteIfPresent(environment, 'ALPHA_MEDIA_CACHE_ROOT')
  setAbsoluteIfPresent(environment, 'ALPHA_FFMPEG_PATH')

  // An unpackaged build gets stable, private defaults while still allowing an
  // operator to override each path explicitly.  The native adapter remains
  // fail-closed when no source/key is registered; these defaults only define
  // where a sealed snapshot and Vault may be placed.
  if (!environment.ALPHA_WCDB_SNAPSHOT_ROOT) {
    environment.ALPHA_WCDB_SNAPSHOT_ROOT = resolve(userData, 'snapshots')
  }
  if (!environment.ALPHA_NATIVE_VAULT_DIR) {
    environment.ALPHA_NATIVE_VAULT_DIR = resolve(userData, 'vault')
  }
  if (!environment.ALPHA_NATIVE_VAULT_KEY_PROVIDER) {
    // Development opens the installed profile too; use the same Vault provider.
    environment.ALPHA_NATIVE_VAULT_KEY_PROVIDER = process.platform === 'win32' && process.arch === 'x64' ? 'dpapi' : 'file'
  }
  environment.ALPHA_NATIVE_VAULT_KEY_PROVIDER = environment.ALPHA_NATIVE_VAULT_KEY_PROVIDER.trim().toLowerCase()
  if (environment.ALPHA_NATIVE_VAULT_KEY_PROVIDER === 'file'
    && !environment.ALPHA_NATIVE_VAULT_ROOT_KEY_FILE
    && !environment.ALPHA_NATIVE_VAULT_TICKET_KEY_FILE) {
    environment.ALPHA_NATIVE_VAULT_ROOT_KEY_FILE = resolve(
      userData,
      'vault',
      'vault-root.key'
    )
  }
  if (environment.ALPHA_NATIVE_VAULT_KEY_PROVIDER === 'windows-hello'
    && !environment.ALPHA_NATIVE_VAULT_WINDOWS_HELLO_ENVELOPE) {
    environment.ALPHA_NATIVE_VAULT_WINDOWS_HELLO_ENVELOPE = resolve(
      userData,
      'vault',
      'windows-hello-v1.bin'
    )
  }

  // Keep the workspace available for diagnostics without ever forwarding a
  // relative component path to a privileged child.
  environment.ALPHA_WORKSPACE_ROOT = workspace
  for (const name of ['ALPHA_N6F_SHELL_DIGEST_HEX', 'ALPHA_N6F_EXPECTED_SHELL_DIGEST_HEX', 'ALPHA_N6F_RUNTIME_TAG_HEX']) {
    const raw = environment[name]?.trim()
    if (raw !== undefined && raw !== '') {
      if (!/^[0-9a-f]{64}$/i.test(raw)) throw new Error('ALPHA_N6F_DIGEST_INVALID')
      environment[name] = raw.toLowerCase()
    } else if (environment[name] !== undefined) {
      delete environment[name]
    }
  }
  return environment
}

function validateTrustDigestEntries(
  manifest: unknown,
  expectedSchema: string,
  domain: string,
  allowLegacyEntries = false
): string {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('AVM_TAMPER_SHELL_BINDING')
  }
  const record = manifest as Record<string, unknown>
  if (record.schema !== undefined && record.schema !== expectedSchema) {
    throw new Error('AVM_TAMPER_SHELL_BINDING')
  }
  const keyMapRaw = record.keys ?? (allowLegacyEntries ? record.entries : undefined)
  if (!keyMapRaw || typeof keyMapRaw !== 'object' || Array.isArray(keyMapRaw)) {
    throw new Error('AVM_TAMPER_SHELL_BINDING')
  }
  const keyMap = keyMapRaw as Record<string, unknown>
  const names = Object.keys(keyMap).sort()
  if (names.length === 0) {
    throw new Error('AVM_TAMPER_SHELL_BINDING')
  }
  const hash = createHash('sha256')
  hash.update(domain)
  for (const name of names) {
    const entry = keyMap[name] as Record<string, unknown> | undefined
    if (!entry || typeof entry !== 'object' || typeof entry.kid !== 'string' || !entry.kid
      || typeof entry.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(entry.sha256)) {
      throw new Error('AVM_TAMPER_SHELL_BINDING')
    }
    hash.update(`${name}:${entry.kid}:${entry.sha256.toLowerCase()}\0`)
  }
  return hash.digest('hex')
}

export function computeComponentTrustBindingDigestFromManifest(manifest: unknown): string {
  return validateTrustDigestEntries(manifest, 'alpha.component-trust.v2', 'alpha.component-trust.n6f.v1\0', true)
}

export function computeLicenseTrustBindingDigestFromManifest(manifest: unknown): string {
  return validateTrustDigestEntries(manifest, 'alpha.license-trust.v2', 'alpha.license-trust.n6f.v1\0', false)
}

export function computeN6fShellBindingDigest(headerSha256Hex: string, componentTrustHex: string, licenseTrustHex: string): string {
  const hash = createHash('sha256')
  hash.update('arcana.n6f.shell-binding.v1\0')
  hash.update(String(headerSha256Hex ?? '').trim().toLowerCase())
  hash.update('\0')
  hash.update(String(componentTrustHex ?? '').trim().toLowerCase())
  hash.update('\0')
  hash.update(String(licenseTrustHex ?? '').trim().toLowerCase())
  return hash.digest('hex')
}

function withNoAsar<T>(fn: () => T): T {
  const proc = process as unknown as { noAsar?: boolean }
  const prev = proc.noAsar
  proc.noAsar = true
  try {
    return fn()
  } finally {
    if (prev === undefined) delete proc.noAsar
    else proc.noAsar = prev
  }
}

export function readAsarHeaderSha256(archivePath: string): string {
  return withNoAsar(() => {
    const fd = openSync(archivePath, 'r')
    try {
      const sizeBuf = Buffer.alloc(8)
      if (readSync(fd, sizeBuf, 0, 8, 0) !== 8) throw new Error('AVM_TAMPER_SHELL_BINDING')
      const headerSize = sizeBuf.readUInt32LE(4)
      if (headerSize < 8 || headerSize > 64 * 1024 * 1024) throw new Error('AVM_TAMPER_SHELL_BINDING')
      const headerBuf = Buffer.alloc(headerSize)
      if (readSync(fd, headerBuf, 0, headerSize, 8) !== headerSize) throw new Error('AVM_TAMPER_SHELL_BINDING')
      const stringLength = headerBuf.readUInt32LE(4)
      if (8 + stringLength > headerSize) throw new Error('AVM_TAMPER_SHELL_BINDING')
      const headerBytes = headerBuf.subarray(8, 8 + stringLength)
      return createHash('sha256').update(headerBytes).digest('hex')
    } finally {
      closeSync(fd)
    }
  })
}

function decodeSignedEnvelopePayload(
  rawJson: string,
  expectedEnvelopeSchema: string
): { payload: string; signature: string; decoded: Record<string, unknown> } {
  let envelope: unknown
  try {
    envelope = JSON.parse(rawJson)
  } catch {
    throw new Error('AVM_TAMPER_SHELL_BINDING')
  }
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
    throw new Error('AVM_TAMPER_SHELL_BINDING')
  }
  const record = envelope as Record<string, unknown>
  if (
    record.schema !== expectedEnvelopeSchema
    || typeof record.payload !== 'string'
    || !record.payload
    || typeof record.signature !== 'string'
    || !record.signature
  ) {
    throw new Error('AVM_TAMPER_SHELL_BINDING')
  }
  let decoded: unknown
  try {
    decoded = JSON.parse(Buffer.from(record.payload, 'base64url').toString('utf8'))
  } catch {
    throw new Error('AVM_TAMPER_SHELL_BINDING')
  }
  if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
    throw new Error('AVM_TAMPER_SHELL_BINDING')
  }
  return {
    payload: record.payload,
    signature: record.signature,
    decoded: decoded as Record<string, unknown>
  }
}

export function computeRuntimePayloadBindingDigests(payloadDir: string): {
  callerDigest: string
  canonicalDigest: string
} {
  const callerPath = join(payloadDir, 'caller.json')
  const canonicalPath = join(payloadDir, 'canonical', 'canonical-set.json')
  if (!existsSync(callerPath) || !existsSync(canonicalPath)) {
    throw new Error('AVM_TAMPER_SHELL_BINDING')
  }
  const caller = decodeSignedEnvelopePayload(readFileSync(callerPath, 'utf8'), 'weflow-lite.runtime-caller.v1')
  if (typeof caller.decoded.packaged !== 'string' && typeof caller.decoded.release !== 'string') {
    throw new Error('AVM_TAMPER_SHELL_BINDING')
  }
  const callerDigest = createHash('sha256')
    .update('alpha.runtime-caller.n6f.v1\0')
    .update(caller.payload)
    .update('\0')
    .update(caller.signature)
    .digest('hex')

  const canonical = decodeSignedEnvelopePayload(readFileSync(canonicalPath, 'utf8'), 'weflow-lite.canonical-envelope.v1')
  if (
    canonical.decoded.schema !== 'weflow-lite.canonical-set.v1'
    || !Array.isArray(canonical.decoded.files)
    || canonical.decoded.files.length === 0
  ) {
    throw new Error('AVM_TAMPER_SHELL_BINDING')
  }
  const canonicalHash = createHash('sha256')
    .update('alpha.canonical-set.n6f.v1\0')
    .update(canonical.payload)
    .update('\0')
    .update(canonical.signature)
  const peerManifestSealedPath = join(payloadDir, 'canonical', 'peer-state.dat.sealed')
  if (existsSync(peerManifestSealedPath)) {
    const peerDigest = createHash('sha256').update(readFileSync(peerManifestSealedPath)).digest('hex')
    canonicalHash.update('\0peer-manifest\0').update(peerDigest)
  }
  return {
    callerDigest,
    canonicalDigest: canonicalHash.digest('hex')
  }
}

export function resolveDesktopN6fEnvironment(options: {
  resourcesRoot: string
  binRoot?: string
  isPackaged?: boolean
}): NodeJS.ProcessEnv {
  const searchDirs = [options.binRoot, join(options.resourcesRoot, 'bin'), options.resourcesRoot].filter(
    (value): value is string => Boolean(value)
  )
  const trustDir = searchDirs.find(dir =>
    existsSync(join(dir, 'component-trust.json')) || existsSync(join(dir, 'license-trust.json'))
  )
  const asarPath = join(options.resourcesRoot, 'app.asar')
  const hasAsar = withNoAsar(() => existsSync(asarPath))
  if (trustDir) {
    const compPath = join(trustDir, 'component-trust.json')
    const licPath = join(trustDir, 'license-trust.json')
    if (!existsSync(compPath) || !existsSync(licPath)) {
      throw new Error('AVM_TAMPER_SHELL_BINDING')
    }
    if (!hasAsar && !options.isPackaged) {
      return {}
    }
    if (!hasAsar) {
      throw new Error('AVM_TAMPER_SHELL_BINDING')
    }
    let compManifest: unknown
    let licManifest: unknown
    try {
      compManifest = JSON.parse(readFileSync(compPath, 'utf8'))
      licManifest = JSON.parse(readFileSync(licPath, 'utf8'))
    } catch {
      throw new Error('AVM_TAMPER_SHELL_BINDING')
    }
    const compDigest = computeComponentTrustBindingDigestFromManifest(compManifest)
    const licDigest = computeLicenseTrustBindingDigestFromManifest(licManifest)
    const headerSha256 = readAsarHeaderSha256(asarPath)
    const shellDigest = computeN6fShellBindingDigest(headerSha256, compDigest, licDigest)
    return {
      ALPHA_N6F_SHELL_DIGEST_HEX: shellDigest,
      ALPHA_N6F_EXPECTED_SHELL_DIGEST_HEX: shellDigest
    }
  }

  const payloadSearchDirs = [
    join(options.resourcesRoot, 'runtime-payload'),
    options.binRoot ? join(dirname(options.binRoot), 'runtime-payload') : undefined,
    join(options.resourcesRoot, 'runtime', 'runtime-payload'),
    options.resourcesRoot
  ].filter((value): value is string => Boolean(value))
  const payloadDir = payloadSearchDirs.find(dir =>
    existsSync(join(dir, 'caller.json')) || existsSync(join(dir, 'canonical', 'canonical-set.json'))
  )
  if (!payloadDir) {
    if (options.isPackaged || hasAsar) throw new Error('AVM_TAMPER_SHELL_BINDING')
    return {}
  }
  if (!hasAsar && !options.isPackaged) {
    return {}
  }
  if (!hasAsar) {
    throw new Error('AVM_TAMPER_SHELL_BINDING')
  }
  const { callerDigest, canonicalDigest } = computeRuntimePayloadBindingDigests(payloadDir)
  const headerSha256 = readAsarHeaderSha256(asarPath)
  const shellDigest = computeN6fShellBindingDigest(headerSha256, callerDigest, canonicalDigest)
  return {
    ALPHA_N6F_SHELL_DIGEST_HEX: shellDigest,
    ALPHA_N6F_EXPECTED_SHELL_DIGEST_HEX: shellDigest
  }
}

export async function prepareRuntimeEnvironment(
  environment: NodeJS.ProcessEnv,
  n6fOptions?: { resourcesRoot?: string; binRoot?: string; isPackaged?: boolean }
): Promise<void> {
  if (n6fOptions?.resourcesRoot) {
    Object.assign(
      environment,
      resolveDesktopN6fEnvironment({
        resourcesRoot: n6fOptions.resourcesRoot,
        binRoot: n6fOptions.binRoot,
        isPackaged: n6fOptions.isPackaged
      })
    )
  }
  const dataRoot = requiredAbsolutePath(environment, 'ALPHA_DATA_DIR')
  const snapshotRoot = requiredAbsolutePath(environment, 'ALPHA_WCDB_SNAPSHOT_ROOT')
  const vaultRoot = requiredAbsolutePath(environment, 'ALPHA_NATIVE_VAULT_DIR')
  const mediaCacheRoot = requiredAbsolutePath(environment, 'ALPHA_MEDIA_CACHE_ROOT')
  assertConfined(dataRoot, snapshotRoot, 'ALPHA_WCDB_SNAPSHOT_ROOT')
  assertConfined(dataRoot, vaultRoot, 'ALPHA_NATIVE_VAULT_DIR')
  await mkdir(snapshotRoot, { recursive: true, mode: 0o700 })
  await mkdir(vaultRoot, { recursive: true, mode: 0o700 })
  await mkdir(mediaCacheRoot, { recursive: true, mode: 0o700 })
  environment.ALPHA_LICENSE_INSTALLATION_ID = await resolveInstallationId(environment, dataRoot)
  const provider = environment.ALPHA_NATIVE_VAULT_KEY_PROVIDER?.trim().toLowerCase()
  if (provider === 'file') {
    if (environment.ALPHA_NATIVE_VAULT_WINDOWS_HELLO_ENVELOPE
      || environment.ALPHA_NATIVE_VAULT_WINDOWS_HELLO_KEY_NAME
      || environment.ALPHA_NATIVE_VAULT_WINDOWS_HELLO_PROMPT
      || environment.ALPHA_NATIVE_VAULT_STORAGE_KEY_FILE) {
      throw new Error('NATIVE_VAULT_KEY_CONFIGURATION_CONFLICT')
    }
    const rootKey = requiredAbsolutePath(environment,
      environment.ALPHA_NATIVE_VAULT_ROOT_KEY_FILE
        ? 'ALPHA_NATIVE_VAULT_ROOT_KEY_FILE'
        : 'ALPHA_NATIVE_VAULT_TICKET_KEY_FILE')
    assertConfined(vaultRoot, rootKey, 'ALPHA_NATIVE_VAULT_ROOT_KEY_FILE')
    await mkdir(dirname(rootKey), { recursive: true, mode: 0o700 })
    // Creation, migration, validation and reads of the Vault root belong to
    // alpha-security-host. Main only prepares the confined storage directory.
    return
  }
  if (provider === 'windows-hello') {
    if (environment.ALPHA_NATIVE_VAULT_ROOT_KEY_FILE
      || environment.ALPHA_NATIVE_VAULT_TICKET_KEY_FILE
      || environment.ALPHA_NATIVE_VAULT_STORAGE_KEY_FILE) {
      throw new Error('NATIVE_VAULT_KEY_CONFIGURATION_CONFLICT')
    }
    const envelope = requiredAbsolutePath(environment, 'ALPHA_NATIVE_VAULT_WINDOWS_HELLO_ENVELOPE')
    assertConfined(vaultRoot, envelope, 'ALPHA_NATIVE_VAULT_WINDOWS_HELLO_ENVELOPE')
    await mkdir(dirname(envelope), { recursive: true, mode: 0o700 })
    if (existsSync(resolve(vaultRoot, 'ticket.key'))) {
      throw new Error('NATIVE_VAULT_KEY_MIGRATION_REQUIRED')
    }
    return
  }
  if (provider === 'dpapi') {
    // The root and the Windows Hello envelope it may carry over have fixed
    // names inside the Vault directory; no key location is configurable.
    if (environment.ALPHA_NATIVE_VAULT_ROOT_KEY_FILE
      || environment.ALPHA_NATIVE_VAULT_TICKET_KEY_FILE
      || environment.ALPHA_NATIVE_VAULT_STORAGE_KEY_FILE
      || environment.ALPHA_NATIVE_VAULT_WINDOWS_HELLO_ENVELOPE
      || environment.ALPHA_NATIVE_VAULT_WINDOWS_HELLO_KEY_NAME
      || environment.ALPHA_NATIVE_VAULT_WINDOWS_HELLO_PROMPT) {
      throw new Error('NATIVE_VAULT_KEY_CONFIGURATION_CONFLICT')
    }
    if (existsSync(resolve(vaultRoot, 'ticket.key'))) {
      throw new Error('NATIVE_VAULT_KEY_MIGRATION_REQUIRED')
    }
    return
  }
  throw new Error('NATIVE_VAULT_KEY_PROVIDER_INVALID')
}

async function resolveInstallationId(
  environment: NodeJS.ProcessEnv,
  dataRoot: string
): Promise<string> {
  const configured = environment.ALPHA_LICENSE_INSTALLATION_ID?.trim().toLowerCase()
  if (configured) {
    if (!isCanonicalUuid(configured)) throw new Error('ALPHA_LICENSE_INSTALLATION_ID_INVALID')
    return configured
  }
  const path = resolve(dataRoot, 'installation-id.v1')
  assertConfined(dataRoot, path, 'ALPHA_LICENSE_INSTALLATION_ID_FILE')
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (existsSync(path)) {
      const metadata = lstatSync(path)
      if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size > 128) {
        throw new Error('ALPHA_LICENSE_INSTALLATION_ID_FILE_INVALID')
      }
      const value = (await readFile(path, 'utf8')).trim().toLowerCase()
      if (!isCanonicalUuid(value)) throw new Error('ALPHA_LICENSE_INSTALLATION_ID_FILE_INVALID')
      await chmod(path, 0o600).catch(() => undefined)
      return value
    }
    const value = randomUUID().toLowerCase()
    try {
      await writeFile(path, `${value}\n`, { flag: 'wx', mode: 0o600 })
      return value
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'EEXIST') throw error
    }
  }
  throw new Error('ALPHA_LICENSE_INSTALLATION_ID_FILE_INVALID')
}

function isCanonicalUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
}

function setAbsoluteIfPresent(environment: NodeJS.ProcessEnv, name: string): void {
  const value = environment[name]?.trim()
  if (!value) {
    delete environment[name]
    return
  }
  if (!isAbsolute(value)) throw new Error(`${name}_MUST_BE_ABSOLUTE`)
  environment[name] = resolve(value)
}

function requiredAbsolutePath(environment: NodeJS.ProcessEnv, name: string): string {
  const value = environment[name]
  if (!value) throw new Error(`${name}_REQUIRED`)
  if (!isAbsolute(value)) throw new Error(`${name}_MUST_BE_ABSOLUTE`)
  return resolve(value)
}

function assertConfined(root: string, candidate: string, name: string): void {
  const child = relative(resolve(root), resolve(candidate))
  if (!child || child === '..' || child.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) || isAbsolute(child)) {
    throw new Error(`${name}_OUTSIDE_USER_DATA`)
  }
}
