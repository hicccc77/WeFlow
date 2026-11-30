import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, readFileSync } from 'node:fs'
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
  for (const name of Object.keys(environment)) {
    if (/^ALPHA_WCDB_WRITER_/i.test(name)) delete environment[name]
  }
  environment.ALPHA_ENABLE_LOCAL_MESSAGE_MUTATIONS = '0'
  environment.ALPHA_ENABLE_MOMENTS_ANTI_DELETE = '0'
  environment.ALPHA_ENABLE_MESSAGE_ANTI_RECALL = '0'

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
  setAbsoluteIfPresent(environment, 'ALPHA_WXPROTO_HOST_PATH')
  setAbsoluteIfPresent(environment, 'ALPHA_AGENT_HOST_PATH')
  setAbsoluteIfPresent(environment, 'ALPHA_AGENT_HOST_NODE')
  setAbsoluteIfPresent(environment, 'ALPHA_COMPONENT_BROKER_PATH')
  setAbsoluteIfPresent(environment, 'ALPHA_PROTECTION_RUNTIME_MATERIALIZER_PATH')
  setAbsoluteIfPresent(environment, 'ALPHA_NATIVE_VAULT_DIR')
  setAbsoluteIfPresent(environment, 'ALPHA_NATIVE_VAULT_ROOT_KEY_FILE')
  setAbsoluteIfPresent(environment, 'ALPHA_NATIVE_VAULT_TICKET_KEY_FILE')
  setAbsoluteIfPresent(environment, 'ALPHA_NATIVE_VAULT_STORAGE_KEY_FILE')
  setAbsoluteIfPresent(environment, 'ALPHA_NATIVE_VAULT_WINDOWS_HELLO_ENVELOPE')
  setAbsoluteIfPresent(environment, 'ALPHA_TRANSCRIPTION_WORKER')
  setAbsoluteIfPresent(environment, 'ALPHA_TRANSCRIPTION_MODEL_ROOT')
  setAbsoluteIfPresent(environment, 'ALPHA_TRANSCRIPTION_MODEL_PATH')
  setAbsoluteIfPresent(environment, 'ALPHA_TRANSCRIPTION_CACHE')
  setAbsoluteIfPresent(environment, 'ALPHA_MEDIA_CACHE_ROOT')
  environment.ALPHA_TRANSCRIPTION_CACHE ??= resolve(environment.ALPHA_MEDIA_CACHE_ROOT!, 'transcription', 'transcripts.sqlite3')
  setAbsoluteIfPresent(environment, 'ALPHA_TRANSCRIPTION_STAGING')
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
  return environment
}

export async function prepareRuntimeEnvironment(environment: NodeJS.ProcessEnv): Promise<void> {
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

export function packagedNativeLibraryPath(resourcesPath: string, platform: NodeJS.Platform = process.platform): string {
  const filename = platform === 'win32'
    ? 'alpha_native.dll'
    : platform === 'darwin'
      ? 'libalpha_native.dylib'
      : 'libalpha_native.so'
  return join(resourcesPath, ...(existsSync(join(resourcesPath, 'bin', 'protection-set.json')) ? ['bin'] : ['native', 'wcdb']), filename)
}

/** Default only: Engine Main keeps any explicit ALPHA_WCDB_LIBRARY_PATH. */
export function packagedWcdbLibraryPath(resourcesPath: string, platform: NodeJS.Platform = process.platform): string {
  const filename = platform === 'win32'
    ? 'alpha_sqlcipher_readonly.dll'
    : platform === 'darwin'
      ? 'libalpha_sqlcipher_readonly.dylib'
      : 'libalpha_sqlcipher_readonly.so'
  return join(resourcesPath, ...(existsSync(join(resourcesPath, 'bin', 'protection-set.json')) ? ['bin'] : ['native', 'wcdb']), filename)
}

export function packagedXkeyHelperPath(resourcesPath: string): string {
  const filename = process.platform === 'win32' ? 'alpha_xkey_helper.exe' : 'alpha_xkey_helper'
  return join(resourcesPath, 'bin', filename)
}

/** The in-process RecoverDbKey provider library (Windows DB acquisition). */
export function packagedXkeyLegacyLibraryPath(resourcesPath: string): string {
  return join(resourcesPath, 'bin', 'alpha_xkey.dll')
}

export function packagedKeyWorkerPath(resourcesPath: string): string {
  const filename = process.platform === 'win32' ? 'alpha-key-worker.exe' : 'alpha-key-worker'
  return join(resourcesPath, 'bin', filename)
}

export function packagedAgentHostPath(resourcesPath: string): string {
  return join(resourcesPath, 'bin', 'alpha-agent-host.cjs')
}

export function packagedComponentBrokerPath(resourcesPath: string): string {
  return join(resourcesPath, 'bin', 'alpha-component-broker.exe')
}

export function packagedProtectionRuntimeMaterializerPath(resourcesPath: string): string {
  return join(resourcesPath, 'bin', 'alpha-protection-runtime-materializer.exe')
}

// Packaged file activation has compiled issuer roots. A sibling manifest or
// parent-process environment must never select a verifier or license endpoint.
function clearLegacyTrust(environment: NodeJS.ProcessEnv): void {
  for (const key of Object.keys(environment)) {
    if (/^ALPHA_(?:COMPONENT_(?:ARTIFACT|CATALOG|DELIVERY|REVOCATION|PERMIT|PROTECTION|VEILFORGE)_SIGNING_|LICENSE_V2_(?:RESPONSE|LEASE)_SIGNING_)/i.test(key)
        || /^(?:ALPHA_LICENSE_(?:BASE_URL|PRODUCT_CODE)|ALPHA_(?:COMPONENT|PEER|RUNTIME_QUALIFICATION)_TRUST_FILE)$/i.test(key)) {
      delete environment[key]
    }
  }
}

/**
 * Bind packaged feature adapters to the exact resources shipped beside the
 * Electron application.  Biz and Agent are started only for the operation
 * that uses them; Message is owned by Engine's typed long-lived client.  The
 * legacy liveness supervisor therefore stays off and cannot create duplicate
 * children.
 */
export function configurePackagedWorkerEnvironment(
  environment: NodeJS.ProcessEnv,
  resourcesPath: string,
  electronExecutable: string = process.execPath
): void {
  if (!isAbsolute(resourcesPath)) throw new Error('RESOURCES_PATH_MUST_BE_ABSOLUTE')
  if (!isAbsolute(electronExecutable)) throw new Error('ALPHA_AGENT_HOST_NODE_MUST_BE_ABSOLUTE')
  clearLegacyTrust(environment)
  // The message/biz base hosts served only the retired permit-less lane and
  // are no longer shipped; never inherit a path to one.
  delete environment.ALPHA_BIZ_WORKER_PATH
  delete environment.ALPHA_MESSAGE_WORKER_PATH
  environment.ALPHA_DATA_HOST_PATH = join(resourcesPath, 'bin', process.platform === 'win32' ? 'alpha-data-host.exe' : 'alpha-data-host')
  environment.ALPHA_NATIVE_HOST_PATH = environment.ALPHA_DATA_HOST_PATH
  environment.ALPHA_SECURITY_HOST_PATH = join(resourcesPath, 'bin', process.platform === 'win32' ? 'alpha-security-host.exe' : 'alpha-security-host')
  environment.ALPHA_AGENT_HOST_PATH = packagedAgentHostPath(resourcesPath)
  environment.ALPHA_AGENT_HOST_NODE = resolve(electronExecutable)
  // Pinned like the workers. ffmpeg-static has no Windows ARM64 build; there
  // media-runtime skips the missing file and falls back to ffmpeg on PATH.
  environment.ALPHA_FFMPEG_PATH = packagedFfmpegPath(resourcesPath)
  environment.ALPHA_WORKER_SUPERVISOR = '0'
  environment.ALPHA_MESSAGE_ROUTING = '1'
  // Official-account export routes through the same provisioned wxproto
  // component; without this the Engine answers BIZ_HOST_NOT_CONFIGURED.
  environment.ALPHA_BIZ_ROUTING = '1'
  // Packaged protocol capability is obtained only from the device-bound
  // component broker. Keep ALPHA_WXPROTO_HOST_PATH as a development input,
  // but discard any inherited value at the packaged boundary.
  delete environment.ALPHA_WXPROTO_HOST_PATH
  if (process.platform === 'win32' && process.arch === 'x64') {
    environment.ALPHA_COMPONENT_BROKER_PATH = packagedComponentBrokerPath(resourcesPath)
    environment.ALPHA_COMPONENT_DELIVERY_MODE = 'device-encrypted'
    delete environment.ALPHA_PROTECTION_RUNTIME_MATERIALIZER_PATH
    environment.ALPHA_WXPROTO_COMPONENT_ROUTING = '1'
    assertConfined(
      requiredAbsolutePath(environment, 'ALPHA_DATA_DIR'),
      requiredAbsolutePath(environment, 'ALPHA_NATIVE_VAULT_DIR'),
      'ALPHA_NATIVE_VAULT_DIR'
    )
    // The Vault root is wrapped for the signed-in Windows user by DPAPI and
    // never prompts. Each Vault operation runs in its own host process, so a
    // Windows Hello root asked for verification several times per key and on
    // every start; Windows Hello stays the opt-in application lock. A root an
    // earlier build left behind Windows Hello is carried over by the host.
    environment.ALPHA_NATIVE_VAULT_KEY_PROVIDER = 'dpapi'
    delete environment.ALPHA_NATIVE_VAULT_WINDOWS_HELLO_ENVELOPE
    delete environment.ALPHA_NATIVE_VAULT_WINDOWS_HELLO_KEY_NAME
    delete environment.ALPHA_NATIVE_VAULT_WINDOWS_HELLO_PROMPT
    delete environment.ALPHA_NATIVE_VAULT_ROOT_KEY_FILE
    delete environment.ALPHA_NATIVE_VAULT_TICKET_KEY_FILE
    delete environment.ALPHA_NATIVE_VAULT_STORAGE_KEY_FILE
  } else {
    delete environment.ALPHA_COMPONENT_BROKER_PATH
    delete environment.ALPHA_PROTECTION_RUNTIME_MATERIALIZER_PATH
    delete environment.ALPHA_WXPROTO_COMPONENT_ROUTING
    delete environment.ALPHA_LICENSE_BASE_URL
    delete environment.ALPHA_LICENSE_PRODUCT_CODE
  }
  // Electron provides the Node runtime for the self-contained Agent Host on
  // clean machines; no system Node installation is part of the product.
  environment.ELECTRON_RUN_AS_NODE = '1'
}

/**
 * Return whether the packaged target includes WeFlow-Lite's automatic Xkey helper.
 * The capability manifest is authoritative; checking the helper file as a
 * fallback keeps older development bundles usable without enabling a missing
 * provider by accident. On Windows, database acquisition additionally runs
 * the in-process RecoverDbKey provider, so bin/alpha_xkey.dll must ship too.
 */
export function packagedXkeyCapability(resourcesPath: string): 'available' | 'unavailable' {
  const helperPath = packagedXkeyHelperPath(resourcesPath)
  const windows = process.platform === 'win32'
  const libraryPath = windows ? packagedXkeyLegacyLibraryPath(resourcesPath) : helperPath
  const target = packagedTargetName()
  try {
    const manifest = JSON.parse(readFileSync(join(resourcesPath, 'target-capabilities.json'), 'utf8')) as {
      targets?: Record<string, { alphaXkey?: string; automaticKeyAcquisition?: string }>
    }
    const entry = manifest.targets?.[target]
    if (entry) {
      return entry.alphaXkey === 'included' && entry.automaticKeyAcquisition === 'included' && existsSync(helperPath) && existsSync(libraryPath)
        ? 'available'
        : 'unavailable'
    }
  } catch {
    // Development bundles created before target-capabilities.json use the
    // helper's presence as the narrow compatibility signal.
  }
  return existsSync(helperPath) && existsSync(libraryPath) ? 'available' : 'unavailable'
}

/** ffmpeg-static's binary (as WeFlow/CipherTalk ship it); media-runtime converts WXGF with it. */
export function packagedFfmpegPath(resourcesPath: string): string {
  return join(resourcesPath, 'bin', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
}

function packagedTargetName(): string {
  const platform = process.platform === 'win32'
    ? 'windows'
    : process.platform === 'darwin' ? 'macos' : process.platform
  const architecture = process.arch === 'x64' ? 'x64' : process.arch === 'arm64' ? 'arm64' : process.arch
  return `${platform}-${architecture}`
}
