/** Own all test output, including evidence, and remove it on every exit path. */
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, realpath, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beginCacheEntry, finishCacheTask } from './dev-cache-maintenance.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
if (args[0] === '--') args.shift()
if (!args.length) throw Error('Usage: npm run cache:run -- node tools/my-test.mjs')
const enclosingTask = process.env.ALPHA_CACHE_TASK_ROOT && resolve(process.env.ALPHA_CACHE_TASK_ROOT) === root
const directory = join(root, '.alpha', 'test-runs', randomUUID())
const generated = join(directory, 'generated'), evidence = join(directory, 'evidence')
const lease = await beginCacheEntry(root, generated, 'test-generated')
let successful = false
try {
  await mkdir(generated, { recursive: true }); await mkdir(evidence)
  console.log('[alpha-test] temporary outputs are removed when this command ends')
  const child = spawn(args[0], args.slice(1), { cwd: root, windowsHide: true, stdio: 'inherit',
    env: { ...process.env, ALPHA_CACHE_TASK_ROOT: root, TMP: generated, TEMP: generated, TMPDIR: generated, PYTHONDONTWRITEBYTECODE: '1',
      ALPHA_TEST_GENERATED_DIR: generated, ALPHA_TEST_EVIDENCE_DIR: evidence } })
  const cancel = signal => {
    if (child.exitCode !== null || child.signalCode !== null) return
    if (process.platform === 'win32' && child.pid) {
      const stop = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
      stop.on('error', () => child.kill(signal))
    } else child.kill(signal)
  }
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => cancel(signal))
  // IPC exercises the same cancellation path on Windows, where kill(SIGTERM)
  // forcibly terminates a process without delivering a JavaScript signal.
  if (process.send) process.on('message', message => { if (message?.type === 'alpha-test-cancel') cancel('SIGTERM') })
  const code = await new Promise((resolveExit, reject) => { child.once('error', reject); child.once('close', code => resolveExit(code ?? 1)) })
  successful = code === 0; process.exitCode = code
} finally {
  try {
    await lease.finish(successful ? 'completed' : 'failed')
    // The exact owned UUID directory, never a caller-supplied cleanup path.
    for (let cursor = directory; cursor !== root; cursor = dirname(cursor)) {
      if ((await lstat(cursor)).isSymbolicLink()) throw Error('DEV_TEST_CLEANUP_LINK_REJECTED')
    }
    if (resolve(await realpath(directory)).toLowerCase() !== resolve(directory).toLowerCase()) throw Error('DEV_TEST_CLEANUP_PATH_CHANGED')
    await rm(directory, { recursive: true, force: true, maxRetries: 3 })
    if (lease.file) await rm(lease.file, { force: true })
  } finally {
    try { if (!enclosingTask) await finishCacheTask(root, successful ? null : Error('test command failed')) }
    finally { if (process.connected) process.disconnect() }
  }
}
