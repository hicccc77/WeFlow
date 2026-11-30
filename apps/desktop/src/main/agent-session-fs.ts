/** Snapshot physical bytes, including .asar files, without Electron's virtual FS. */
import * as nodeFs from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const physicalFs: typeof nodeFs = process.versions.electron
  ? createRequire(join(process.cwd(), '__alpha_session_fs__.cjs'))('original-fs')
  : nodeFs
export const { lstat, mkdir, open, readFile, readdir, realpath, rename, rm, chmod, copyFile, writeFile } = physicalFs.promises
