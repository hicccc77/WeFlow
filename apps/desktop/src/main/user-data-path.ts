import { lstatSync, mkdirSync, readdirSync, realpathSync } from 'node:fs'
import { isAbsolute, join, relative } from 'node:path'
import { PRODUCT_NAME } from '../shared/brand.ts'

const PREVIOUS_LITE_DIRECTORY = 'WeFlow Lite'
const UNIX_CHROMIUM_SINGLETON_SYMLINKS = new Set([
  'SingletonLock',
  'SingletonCookie',
  'SingletonSocket'
])

function profileExists(path: string): boolean {
  try {
    if (!lstatSync(path).isDirectory()) throw new Error('LITE_PROFILE_PATH_INVALID')
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

/** Run before any stores, sessions or the single-instance lock are created. */
export function configureApplicationUserData(app: {
  getPath(name: 'appData'): string
  setPath(name: 'userData' | 'sessionData', path: string): void
}, roamingDirectory = app.getPath('appData')): string {
  if (!isAbsolute(roamingDirectory)) throw new Error('LITE_PROFILE_PATH_INVALID')
  const appData = realpathSync.native(roamingDirectory)
  const preferred = join(appData, PRODUCT_NAME)
  const previous = join(appData, PREVIOUS_LITE_DIRECTORY)
  // Keep an existing Lite profile in place. Both names are exclusive to Lite.
  const root = profileExists(preferred) || !profileExists(previous) ? preferred : previous
  mkdirSync(root, { recursive: true, mode: 0o700 })
  if (relative(root, realpathSync.native(root))) throw new Error('LITE_PROFILE_PATH_REDIRECTED')
  for (const entry of readdirSync(root)) {
    const info = lstatSync(join(root, entry))
    const allowedSingleton = process.platform !== 'win32'
      && info.isSymbolicLink()
      && UNIX_CHROMIUM_SINGLETON_SYMLINKS.has(entry)
    if ((info.isSymbolicLink() && !allowedSingleton)
      || (/\.(?:db|sqlite3)(?:-wal|-shm|-journal)?$/i.test(entry) && info.nlink !== 1)) {
      throw new Error('LITE_PROFILE_STORAGE_REDIRECTED')
    }
  }
  app.setPath('userData', root)
  app.setPath('sessionData', root)
  return root
}
