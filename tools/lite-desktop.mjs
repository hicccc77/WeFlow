/** The desktop shell is built here. Private components enter only as local runtime resources. */
import { spawn } from 'node:child_process'
import { lstatSync } from 'node:fs'
import { constants as osConstants, cpus, setPriority } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { finishCacheTask } from './dev-cache-maintenance.mjs'

function setLowPriority(child) {
  if (process.platform === 'win32' && child.pid) {
    try {
      setPriority(child.pid, osConstants.priority.PRIORITY_BELOW_NORMAL)
    } catch {
      // Ignore if the process already exited.
    }
  }
}

function packageThreadLimit() {
  const logical = cpus().length || 1
  return Math.max(2, Math.min(12, Math.floor(logical / 2) || 1))
}

function runAsync(command, args, { env, stdio = 'inherit', lowPriority = false } = {}) {
  return new Promise((resolveExit, reject) => {
    const child = spawn(command, args, { windowsHide: true, stdio, env })
    if (lowPriority) setLowPriority(child)
    child.once('error', reject)
    child.once('exit', code => {
      if (code === 0) resolveExit(0)
      else {
        const error = new Error(`${command} exited with ${code ?? 1}`)
        error.status = code ?? 1
        reject(error)
      }
    })
  })
}

function checkRuntimeReleaseBinary(executable) {
  const info = lstatSync(executable)
  if (!info.isFile() || info.isSymbolicLink() || info.size < 1) {
    throw new Error(`Invalid Lite runtime executable at ${executable}`)
  }
}

function packageCommandForHost() {
  if (process.platform === 'win32' && process.arch === 'x64') {
    return { script: 'package:windows', executable: 'weflow-lite-runtime-release.exe' }
  }
  if (process.platform === 'darwin' && process.arch === 'arm64') {
    return { script: 'package:macos', executable: 'weflow-lite-runtime-release' }
  }
  if (process.platform === 'linux' && process.arch === 'x64') {
    return { script: 'package:linux', executable: 'weflow-lite-runtime-release' }
  }
  throw new Error('The Lite resource build supports Windows x64, macOS ARM64, and Linux x64')
}

const hostConfig = packageCommandForHost()
const root = fileURLToPath(new URL('../', import.meta.url))
const desktop = fileURLToPath(new URL('../apps/desktop/', import.meta.url))
const resources = join(desktop, 'resources', 'runtime', 'runtime-payload')
const verifierExecutable = join(resources, hostConfig.executable)
const mode = process.argv[2]
if (process.argv.length !== 3 || !['dev', 'package'].includes(mode)) throw new Error('Expected dev or package')
try {
  checkRuntimeReleaseBinary(verifierExecutable)
} catch (error) {
  throw new Error(`Install the verified Lite runtime payload in ${resources}`, { cause: error })
}

const enclosingTask = process.env.ALPHA_CACHE_TASK_ROOT && resolve(process.env.ALPHA_CACHE_TASK_ROOT) === resolve(root)
const threadCap = String(packageThreadLimit())
const taskEnv = {
  ...process.env,
  ALPHA_CACHE_TASK_ROOT: resolve(root),
  ...(mode === 'package' ? {
    UV_THREADPOOL_SIZE: process.env.UV_THREADPOOL_SIZE || threadCap,
    GOMAXPROCS: process.env.GOMAXPROCS || threadCap,
    RAYON_NUM_THREADS: process.env.RAYON_NUM_THREADS || threadCap,
    CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS || threadCap,
    CMAKE_BUILD_PARALLEL_LEVEL: process.env.CMAKE_BUILD_PARALLEL_LEVEL || threadCap
  } : {})
}
const npm = process.env.npm_execpath
if (!npm) throw new Error('Start the shell through npm run dev or npm run package')
const shellCommand = mode === 'dev' ? 'dev' : hostConfig.script
let failure = null
try {
  let code = 1
  try {
    code = await runAsync(process.execPath, [npm, '--prefix', desktop, 'run', shellCommand], {
      env: taskEnv, stdio: 'inherit', lowPriority: mode === 'package'
    })
  } catch (error) {
    if (typeof error?.status === 'number') code = error.status
    else throw error
  }
  if (failure === null) {
    if (code !== 0) failure = new Error(`lite-desktop ${mode} exited with ${code}`)
    process.exitCode = code
  }
} catch (error) {
  console.error(error)
  failure = error
  process.exitCode = 1
} finally {
  if (!enclosingTask) await finishCacheTask(root, failure)
}
