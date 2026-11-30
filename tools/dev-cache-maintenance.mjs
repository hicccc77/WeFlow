/** Local development housekeeping; never part of component admission or packaging. */
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { lstat, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const disabled = () => Boolean(process.env.CI || process.env.ALPHA_RELEASE_BUILD === '1')
const valid = (kind, path) => kind === 'build' ? /^\.alpha\/dev-builds\/[a-f0-9-]{36}$/.test(path)
  : kind === 'backup' ? /^\.alpha\/dev-backups\/[a-f0-9-]{36}$/.test(path)
  : kind === 'test-generated' ? /^\.alpha\/test-runs\/[a-f0-9-]{36}\/generated$/.test(path)
  : kind === 'google-runtime' ? /^\.alpha\/agent-google-builds\/[a-f0-9-]{36}$/.test(path)
  : kind === 'ui-test' && /^apps\/desktop\/build\/(agent-page-render-[a-zA-Z0-9]+|ui-motion-\d+)$/.test(path)

export async function beginCacheEntry(root, path, kind) {
  const noop = { finish: async () => {} }
  if (disabled() || !existsSync(join(root, 'tools', 'dev-cache-policy.json'))) return noop
  root = resolve(root); path = resolve(path)
  const name = relative(root, path).replaceAll('\\', '/')
  if (isAbsolute(name) || !valid(kind, name)) throw Error('DEV_CACHE_PATH_INVALID')
  const directory = join(root, '.alpha', 'dev-cache', 'entries')
  for (let cursor = path; cursor !== root; cursor = dirname(cursor)) {
    try { if ((await lstat(cursor)).isSymbolicLink()) throw Error('DEV_CACHE_LINK_REJECTED') }
    catch (error) { if (error.code !== 'ENOENT') throw error }
  }
  // Keep bookkeeping out of signed/closed runtime and artifact directories.
  for (let cursor = directory; cursor !== root; cursor = dirname(cursor)) {
    try { if ((await lstat(cursor)).isSymbolicLink()) throw Error('DEV_CACHE_LINK_REJECTED') }
    catch (error) { if (error.code !== 'ENOENT') throw error }
  }
  await mkdir(directory, { recursive: true })
  for (let cursor = directory; cursor !== root; cursor = dirname(cursor)) {
    if ((await lstat(cursor)).isSymbolicLink()) throw Error('DEV_CACHE_LINK_REJECTED')
  }
  const file = join(directory, createHash('sha256').update(name).digest('hex') + '.json')
  const record = { schema: 'alpha.dev-cache-entry.v1', kind, path: name, pid: process.pid, state: 'active', created: Date.now() / 1000 }
  const save = async () => {
    const temporary = file + '.' + randomUUID() + '.tmp'
    try {
      await writeFile(temporary, JSON.stringify(record), { flag: 'wx', mode: 0o600 })
      await rename(temporary, file)
    } finally { await rm(temporary, { force: true }) }
  }
  await save()
  return { file, finish: async (state = 'completed') => {
    if (!['completed', 'failed'].includes(state)) throw Error('DEV_CACHE_STATE_INVALID')
    record.state = state; record.finished = Date.now() / 1000
    await save()
  } }
}

export async function enforceCacheBudget(root = ROOT) {
  const python = process.env.ALPHA_PYTHON || (existsSync(join(root, '.alpha', 'venv', 'Scripts', 'python.exe'))
    ? join(root, '.alpha', 'venv', 'Scripts', 'python.exe') : process.platform === 'win32' ? 'python' : 'python3')
  const child = spawn(python, ['-B', join(root, 'tools', 'dev-cache-maintenance.py'), '--apply', '--retained'], {
    cwd: root, stdio: 'inherit', windowsHide: true
  })
  const code = await new Promise((resolveExit, reject) => {
    child.once('error', reject); child.once('exit', code => resolveExit(code ?? 1))
  })
  if (code !== 0) throw Error('DEV_CACHE_RESIDUE_BLOCKED: task-end cleanup/check failed; retained build outputs must total at most 10,000,000,000 bytes.')
}

/** A cleanup failure is additional evidence; preserve the original failure. */
export async function finishCacheTask(root, failure, enforce = enforceCacheBudget, report = message => process.stderr.write(message + '\n')) {
  try { await enforce(root) } catch (error) {
    if (!failure) throw error
    report(`[alpha-dev] task-end cleanup also failed: ${error.message}`)
  }
}

export async function trackCacheEntry(root, path, kind) {
  try { return await beginCacheEntry(root, path, kind) }
  catch { return { finish: async () => {} } } // Unregistered paths are never auto-deleted.
}

export function scheduleCacheMaintenance(root = ROOT) {
  if (disabled()) return
  if (process.env.ALPHA_CACHE_TASK_ROOT && resolve(process.env.ALPHA_CACHE_TASK_ROOT) === resolve(root)) return
  const python = process.env.ALPHA_PYTHON || (existsSync(join(root, '.alpha', 'venv', 'Scripts', 'python.exe'))
    ? join(root, '.alpha', 'venv', 'Scripts', 'python.exe') : process.platform === 'win32' ? 'python' : 'python3')
  // A detached Windows venv python.exe relaunches a console Python, bypassing
  // the parent's windowsHide. Its GUI sibling keeps both hops consoleless.
  const executable = process.platform === 'win32' ? backgroundPython(root, python) : python
  if (!executable) return // Optional maintenance must never fall back to a visible console.
  const child = spawn(executable, ['-B', join(root, 'tools', 'dev-cache-maintenance.py'), '--auto', '--apply', '--retained'], {
    cwd: root, env: process.env, detached: true, windowsHide: true, stdio: 'ignore'
  })
  child.on('error', () => {})
  child.unref()
}

function backgroundPython(root, python) {
  const candidates = isAbsolute(python) || /[\\/]/.test(python) ? [resolve(root, python)]
    : (process.env.PATH || '').split(';').filter(Boolean).map(directory => join(directory, /\.exe$/i.test(python) ? python : python + '.exe'))
  const installed = candidates.find(path => existsSync(path))
  if (!installed || !/^pythonw?(?:\d+(?:\.\d+)*)?\.exe$/i.test(basename(installed))) return undefined
  const windowless = /^pythonw/i.test(basename(installed)) ? installed : join(dirname(installed), 'pythonw.exe')
  return existsSync(windowless) ? windowless : undefined
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.slice(2).join(' ') === '--schedule') scheduleCacheMaintenance()
  else {
    const args = process.argv.slice(2)
    if (args.some(arg => !['--apply', '--report', '--retained'].includes(arg))) throw Error('Use --report or --apply --retained after task cleanup')
    const python = process.env.ALPHA_PYTHON || (existsSync(join(ROOT, '.alpha', 'venv', 'Scripts', 'python.exe'))
      ? join(ROOT, '.alpha', 'venv', 'Scripts', 'python.exe') : process.platform === 'win32' ? 'python' : 'python3')
    const child = spawn(python, ['-B', join(ROOT, 'tools', 'dev-cache-maintenance.py'), ...args.filter(a => a !== '--report')], { cwd: ROOT, stdio: 'inherit', windowsHide: true })
    child.on('error', error => { console.error(error.message); process.exitCode = 1 })
    child.on('exit', code => { process.exitCode = code ?? 1 })
  }
}
