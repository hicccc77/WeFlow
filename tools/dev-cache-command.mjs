/** Check retained outputs when the outermost task ends; active builds have no quota. */
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { enforceCacheBudget } from './dev-cache-maintenance.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const [script] = process.argv.slice(2)
if (!script || !process.env.npm_execpath) throw Error('Run this wrapper through a package script')
const enclosingTask = process.env.ALPHA_CACHE_TASK_ROOT && resolve(process.env.ALPHA_CACHE_TASK_ROOT) === resolve(root)
try {
  const child = spawn(process.execPath, [resolve(process.env.npm_execpath), 'run', script], {
    cwd: process.cwd(), env: { ...process.env, ALPHA_CACHE_TASK_ROOT: resolve(root) }, windowsHide: true, stdio: 'inherit'
  })
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
    if (process.platform === 'win32' && child.pid) {
      const stop = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
      stop.on('error', () => child.kill(signal))
    } else child.kill(signal)
  })
  process.exitCode = await new Promise((resolveExit, reject) => {
    child.once('error', reject); child.once('close', code => resolveExit(code ?? 1))
  })
} finally { if (!enclosingTask) await enforceCacheBudget(root) }
