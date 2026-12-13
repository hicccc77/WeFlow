import { constants, type BigIntStats } from 'node:fs'
import { lstat, open, opendir, realpath } from 'node:fs/promises'
import { readWeChatGlobalAccount, type WeChatGlobalAccount } from './wechat-global-config.ts'
import { readWeChatLoginAvatar } from './wechat-login-avatar.ts'
import { createHash } from 'node:crypto'
import { basename, dirname, isAbsolute, join, parse, resolve, sep, win32, posix } from 'node:path'
import { accountDirectoryUsername, type AccountDataSourceCandidate, type AccountDataSourceDetection, type AccountDirectorySelection } from '../shared/account-discovery.ts'

export const ACCOUNT_DISCOVERY_LIMITS = Object.freeze({ roots: 40, entriesPerDirectory: 128, entries: 512, candidates: 32, configBytes: 8192, avatarChars: 2 * 1024 * 1024, nicknameChars: 64 })
// This MD5 is the public configuration filename defined by Weixin, not an
// integrity check, password derivation, or a hash of user files.
const WINDOWS_CONFIG_FILENAME = `${createHash('md5').update('KEY_LAST_XWEACHAT_FILE_DIR').digest('hex')}.ini`

export type AccountDiscoveryContext = {
  platform: NodeJS.Platform
  home: string
  documents: string
  appData: string
}

type Root = { path: string; origin: AccountDataSourceCandidate['origin'] }
type Stamp = { path: string; stat: BigIntStats }
type DiscoveryIO = { lstat: typeof lstat; realpath: typeof realpath; opendir: typeof opendir; open: typeof open }
const nativeIO: DiscoveryIO = { lstat, realpath, opendir, open }

function diagnostic(error: unknown): string {
  if (error instanceof Error && /^SOURCE_[A-Z_]+$/.test(error.message)) return error.message
  return 'SOURCE_DIRECTORY_UNREADABLE'
}
function missing(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && ['ENOENT', 'ENOTDIR'].includes(String(error.code)))
}
function identity(a: BigIntStats, b: BigIntStats): boolean { return a.dev === b.dev && a.ino === b.ino }
function pathKey(value: string): string { return process.platform === 'win32' ? value.toLowerCase() : value }

function normalizedAccountPath(value: unknown, allowVolumeRoot = false): string {
  if (typeof value !== 'string' || !value || value !== value.trim() || value.length > 1024 || Buffer.byteLength(value) > 4096
    || /[\x00-\x1f\x7f]/.test(value) || !isAbsolute(value) || /^(?:\\\\|\/\/)/.test(value)
    || value.split(/[\\/]/).some((part) => part === '.' || part === '..')) throw new Error('SOURCE_PATH_INVALID')
  if (process.platform === 'win32' && (!/^[a-zA-Z]:[\\/]/.test(value) || value.slice(2).includes(':'))) throw new Error('SOURCE_PATH_INVALID')
  const absolute = resolve(value)
  if (!allowVolumeRoot && absolute === parse(absolute).root) throw new Error('SOURCE_ROOT_TOO_BROAD')
  return absolute
}

export function validateAccountDirectoryPath(value: unknown): string { return normalizedAccountPath(value) }

// Moving WeChat's data off the system drive usually leaves a junction or
// symlink behind (mklink /J, or a redirected Documents/AppData). A link the
// user's path goes through is followed exactly once, here: discovery then
// checks and reports the real directory, so the stored source and every later
// access walk plain directories and a retargeted link cannot swap them.
async function realDirectory(value: string, io: DiscoveryIO): Promise<string> {
  return validateAccountDirectoryPath(await io.realpath(validateAccountDirectoryPath(value)))
}

// Every ancestor is checked, not just the leaf. In particular, a junction above
// db_storage is not accepted as a harmless ordinary directory.
async function directoryStamps(value: string, io: DiscoveryIO): Promise<Stamp[]> {
  const absolute = validateAccountDirectoryPath(value)
  const root = parse(absolute).root
  const paths = [root]
  let cursor = root
  for (const part of absolute.slice(root.length).split(sep).filter(Boolean)) {
    cursor = join(cursor, part)
    paths.push(cursor)
  }
  const stamps: Stamp[] = []
  for (const path of paths) {
    const stat = await io.lstat(path, { bigint: true })
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('SOURCE_LINK_OR_DIRECTORY_INVALID')
    stamps.push({ path, stat })
  }
  if (pathKey(await io.realpath(absolute)) !== pathKey(absolute)) throw new Error('SOURCE_PATH_REDIRECTED')
  return stamps
}

async function recheck(stamps: Stamp[], io: DiscoveryIO): Promise<void> {
  for (const prior of stamps) {
    const current = await io.lstat(prior.path, { bigint: true })
    if (!current.isDirectory() || current.isSymbolicLink() || !identity(current, prior.stat)) throw new Error('SOURCE_DIRECTORY_CHANGED')
  }
}

function addDiagnostic(result: AccountDataSourceDetection, code: string): void {
  if (!result.diagnostics.includes(code)) result.diagnostics.push(code)
}

async function directoryNames(path: string, result: AccountDataSourceDetection, io: DiscoveryIO): Promise<string[]> {
  const stamps = await directoryStamps(path, io)
  const directory = await io.opendir(path, { bufferSize: 16 })
  const names: string[] = []
  let visited = 0
  try {
    while (true) {
      const entry = await directory.read()
      if (!entry) break
      if (visited >= ACCOUNT_DISCOVERY_LIMITS.entriesPerDirectory || result.visitedEntries >= ACCOUNT_DISCOVERY_LIMITS.entries) {
        result.truncated = true
        break
      }
      visited++
      result.visitedEntries++
      if (entry.isSymbolicLink()) { addDiagnostic(result, 'SOURCE_LINK_SKIPPED'); continue }
      if (entry.isDirectory()) names.push(entry.name)
    }
  } finally { await directory.close() }
  await recheck(stamps, io)
  return names.sort()
}

async function inspectStorage(path: string, origin: Root['origin'], result: AccountDataSourceDetection, io: DiscoveryIO): Promise<boolean> {
  const database = join(path, 'session', 'session.db')
  try {
    const stamps = await directoryStamps(dirname(database), io)
    const before = await io.lstat(database, { bigint: true })
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1n || before.size <= 0n) {
      if (before.isSymbolicLink() || before.nlink !== 1n) addDiagnostic(result, 'SOURCE_LINK_SKIPPED')
      return false
    }
    await recheck(stamps, io)
    const after = await io.lstat(database, { bigint: true })
    if (!after.isFile() || after.isSymbolicLink() || !identity(before, after)) throw new Error('SOURCE_DIRECTORY_CHANGED')
    const storage = validateAccountDirectoryPath(path)
    if (result.candidates.some((candidate) => pathKey(candidate.path) === pathKey(storage))) return true
    if (result.candidates.length >= ACCOUNT_DISCOVERY_LIMITS.candidates) { result.truncated = true; return true }
    result.candidates.push({
      path: storage,
      accountDirectory: basename(storage).toLowerCase() === 'db_storage' ? basename(dirname(storage)) : basename(storage),
      // Session database modification time approximates the account's last
      // local activity for the source picker; identity still needs the key.
      lastActiveUnixMs: after.mtimeMs > 0 && Number.isSafeInteger(Number(after.mtimeMs)) ? String(Number(after.mtimeMs)) : undefined,
      origin, layout: 'wechat-v4-session', detected: true, usable: false, enabled: false, verified: false
    })
    return true
  } catch (error) {
    if (!missing(error)) addDiagnostic(result, diagnostic(error))
    return false
  }
}

async function scanRoot(root: Root, result: AccountDataSourceDetection, io: DiscoveryIO): Promise<void> {
  if (result.checkedRoots >= ACCOUNT_DISCOVERY_LIMITS.roots || result.candidates.length >= ACCOUNT_DISCOVERY_LIMITS.candidates) { result.truncated = true; return }
  result.checkedRoots++
  const candidateStart = result.candidates.length
  try {
    const stamps = await directoryStamps(root.path, io)
    if (await inspectStorage(root.path, root.origin, result, io)
      || await inspectStorage(join(root.path, 'db_storage'), root.origin, result, io)) {
      await recheck(stamps, io)
      return
    }
    const names = await directoryNames(root.path, result, io)
    for (const name of names) {
      if (result.candidates.length >= ACCOUNT_DISCOVERY_LIMITS.candidates) { result.truncated = true; break }
      const account = join(root.path, name)
      if (!await inspectStorage(join(account, 'db_storage'), root.origin, result, io)) await inspectStorage(account, root.origin, result, io)
    }
    await recheck(stamps, io)
  } catch (error) {
    result.candidates.splice(candidateStart)
    if (!missing(error)) addDiagnostic(result, diagnostic(error))
  }
}

export function defaultAccountDataRoots(context: AccountDiscoveryContext): string[] {
  const paths = context.platform === 'win32' ? win32 : posix
  const roots = [paths.join(context.documents, 'xwechat_files'), paths.join(context.documents, 'WeChat Files')]
  if (context.platform === 'darwin') {
    roots.unshift(paths.join(context.home, 'Library/Containers/com.tencent.xinWeChat/Data/Documents/xwechat_files'))
  } else if (context.platform === 'linux') {
    roots.push(paths.join(context.documents, 'WeChat_Data/xwechat_files'), paths.join(context.home, '.local/share/WeChat/xwechat_files'),
      paths.join(context.home, '.xwechat/xwechat_files'), paths.join(context.home, '.var/app/com.tencent.WeChat/data/WeChat/xwechat_files'))
  }
  roots.push(paths.join(context.home, 'xwechat_files'))
  if (context.platform === 'win32') roots.push(paths.join(context.home, 'WeChat Files'))
  return roots
}

/**
 * Where the system directory chooser opens. The macOS panel hides ~/Library, and
 * WeChat 4.x keeps its data in its container there, so on macOS it starts in that
 * xwechat_files folder (the panel falls back to its usual place when it is absent).
 */
export function accountDirectoryDialogStart(platform: string, home: string): string | undefined {
  return platform === 'darwin' ? posix.join(home, 'Library/Containers/com.tencent.xinWeChat/Data/Documents/xwechat_files') : undefined
}

export function resolveWechatConfiguredRoot(value: string, documents: string): string {
  const token = /^mydocument(?::(\d*))?$/i.exec(value.trim())
  if (token) {
    const csidl = token[1] ? Number(token[1]) : 5
    // Accept the known Documents id with the legacy CREATE flag, but only use
    // Electron's already-resolved Documents path; never create a system folder.
    if (!Number.isSafeInteger(csidl) || csidl < 0 || csidl > 0xffff_ffff || ![5, 0x8005].includes(csidl & 0xffff)) throw new Error('SOURCE_CONFIG_INVALID')
    return join(validateAccountDirectoryPath(documents), 'xwechat_files')
  }
  const base = normalizedAccountPath(value.trim(), true)
  return basename(base).toLowerCase() === 'xwechat_files' ? base : join(base, 'xwechat_files')
}

async function windowsConfiguredRoot(context: AccountDiscoveryContext, result: AccountDataSourceDetection, io: DiscoveryIO): Promise<string | null> {
  try {
    const config = join(await realDirectory(join(context.appData, 'Tencent', 'xwechat', 'config'), io), WINDOWS_CONFIG_FILENAME)
    const parents = await directoryStamps(dirname(config), io)
    const before = await io.lstat(config, { bigint: true })
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1n || before.size <= 0n || before.size > BigInt(ACCOUNT_DISCOVERY_LIMITS.configBytes)) throw new Error('SOURCE_CONFIG_INVALID')
    const handle = await io.open(config, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
    let bytes: Buffer
    try {
      const held = await handle.stat({ bigint: true })
      if (!identity(before, held) || held.size !== before.size) throw new Error('SOURCE_CONFIG_CHANGED')
      const buffer = Buffer.alloc(ACCOUNT_DISCOVERY_LIMITS.configBytes + 1)
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
      if (bytesRead !== Number(before.size)) throw new Error('SOURCE_CONFIG_CHANGED')
      bytes = buffer.subarray(0, bytesRead)
    } finally { await handle.close() }
    await recheck(parents, io)
    const after = await io.lstat(config, { bigint: true })
    if (!identity(before, after) || after.isSymbolicLink() || before.size !== after.size
      || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) throw new Error('SOURCE_CONFIG_CHANGED')
    const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8'
    return resolveWechatConfiguredRoot(new TextDecoder(encoding, { fatal: true }).decode(bytes), context.documents)
  } catch (error) {
    if (!missing(error)) addDiagnostic(result, diagnostic(error) === 'SOURCE_DIRECTORY_UNREADABLE' ? 'SOURCE_CONFIG_INVALID' : diagnostic(error))
    return null
  }
}

function emptyDetection(): AccountDataSourceDetection { return { candidates: [], checkedRoots: 0, visitedEntries: 0, truncated: false, diagnostics: [] } }

type GlobalAccounts = (root: string) => Promise<WeChatGlobalAccount | null>
function globalAccounts(): GlobalAccounts {
  const read = new Map<string, Promise<WeChatGlobalAccount | null>>()
  return (root) => {
    let account = read.get(pathKey(root))
    if (!account) read.set(pathKey(root), account = readWeChatGlobalAccount(root))
    return account
  }
}

// Who each folder belongs to, for the source picker: the avatar WeChat keeps
// for every account that signed in here, and the nickname of the latest login.
// Neither proves the folder is a readable database; connecting still needs the key.
async function describeCandidates(result: AccountDataSourceDetection, globals: GlobalAccounts, io: DiscoveryIO): Promise<void> {
  let avatarChars = ACCOUNT_DISCOVERY_LIMITS.avatarChars
  for (const candidate of result.candidates) {
    const account = basename(candidate.path).toLowerCase() === 'db_storage' ? dirname(candidate.path) : candidate.path
    const root = dirname(account)
    // A username may itself end in `_xxxx`, so the whole folder name is tried too.
    const usernames = [...new Set([accountDirectoryUsername(candidate.accountDirectory), candidate.accountDirectory])]
    const latest = await globals(root)
    const latestLogin = latest && usernames.includes(latest.wxid) ? latest : null
    candidate.wxid = latestLogin?.wxid ?? usernames[0]
    const rawNickname = latestLogin?.nickname.replace(/[\x00-\x1f\x7f]/g, '') ?? ''
    // Keep intentional whitespace nicknames instead of falling back to the folder/wxid.
    const nickname = Array.from(rawNickname.trim() || rawNickname).slice(0, ACCOUNT_DISCOVERY_LIMITS.nicknameChars).join('')
    if (nickname) candidate.nickname = nickname
    for (const username of latestLogin ? [latestLogin.wxid] : usernames) {
      const avatar = await readWeChatLoginAvatar(root, username, latestLogin?.avatarUrl, io)
      if (!avatar) continue
      if (avatar.length <= avatarChars) { candidate.avatarDataUrl = avatar; avatarChars -= avatar.length }
      break
    }
  }
}

export async function detectAccountDataSources(context: AccountDiscoveryContext, io: DiscoveryIO = nativeIO): Promise<AccountDataSourceDetection> {
  const result = emptyDetection()
  const globals = globalAccounts()
  const roots: Root[] = []
  if (context.platform === 'win32') {
    const configured = await windowsConfiguredRoot(context, result, io)
    if (configured) roots.push({ path: configured, origin: 'wechat-config' })
  }
  if (context.platform === 'darwin') {
    const support = join(context.home, 'Library/Containers/com.tencent.xinWeChat/Data/Library/Application Support/com.tencent.xinWeChat')
    try {
      const real = await realDirectory(support, io)
      for (const name of await directoryNames(real, result, io)) {
        if (/^\d+(?:\.\d+)+(?:b\d+(?:\.\d+)*)?$/.test(name)) roots.push({ path: join(real, name), origin: 'default' })
      }
    } catch (error) { if (!missing(error)) addDiagnostic(result, diagnostic(error)) }
  }
  roots.push(...defaultAccountDataRoots(context).map((path) => ({ path, origin: 'default' as const })))
  const seen = new Set<string>()
  for (const root of roots) {
    try {
      const normalized = await realDirectory(root.path, io)
      if (seen.has(pathKey(normalized))) continue
      seen.add(pathKey(normalized))
      await scanRoot({ ...root, path: normalized }, result, io)
      if (!result.currentAccount) {
        const account = await globals(normalized)
        if (account && (account.wxid || account.nickname)) result.currentAccount = account
      }
      if (result.checkedRoots >= ACCOUNT_DISCOVERY_LIMITS.roots || result.visitedEntries >= ACCOUNT_DISCOVERY_LIMITS.entries) { result.truncated = true; break }
    } catch (error) { if (!missing(error)) addDiagnostic(result, diagnostic(error)) }
  }
  await describeCandidates(result, globals, io)
  return result
}

export async function chooseAccountDataDirectory(select: () => Promise<string | null>, io: DiscoveryIO = nativeIO): Promise<AccountDirectorySelection> {
  const selected = await select()
  if (selected === null) return { canceled: true }
  const path = await realDirectory(selected, io)
  await directoryStamps(path, io)
  const detection = emptyDetection()
  await scanRoot({ path, origin: 'user-selection' }, detection, io)
  if (detection.candidates.length === 0) throw new Error(detection.diagnostics[0] ?? 'SOURCE_LAYOUT_NOT_FOUND')
  await describeCandidates(detection, globalAccounts(), io)
  return { canceled: false, path, detection }
}
