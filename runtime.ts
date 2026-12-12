import {join, resolve, isAbsolute} from 'node:path'
import {statSync} from 'node:fs'

const home = process.env.WEFLOW_HOME || ''
const data = process.env.WEFLOW_DATA || join(process.env.APPDATA || '', 'WeFlow-Lite')
export const app = {
  workspace: resolve(home),
  resources: resolve(home, 'resources'),
  isPackaged: true,
  getVersion: () => '1.4.1',
  getPath: (_key: 'userData') => data
}
export function validate() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('WINDOWS_X64_REQUIRED')
  if (!isAbsolute(home)) throw Error('SET_WEFLOW_HOME')
  if (!isAbsolute(data) || !statSync(data, {throwIfNoEntry:false})?.isDirectory()) throw Error('CHECK_WEFLOW_DATA')
  for (const name of ['app.asar','runtime-payload/weflow-lite-runtime-release.exe']) {
    if (!statSync(join(app.resources,name), {throwIfNoEntry:false})?.isFile()) throw Error('CHECK_WEFLOW_RESOURCES')
  }
}
