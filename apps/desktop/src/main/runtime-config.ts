import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync } from 'node:fs'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve } from 'node:path'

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
