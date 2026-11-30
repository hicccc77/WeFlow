const { join } = require('node:path')
const { lstat, unlink } = require('node:fs/promises')

module.exports = async context => {
  const resources = join(context.appOutDir, 'resources')
  await unlink(join(resources, 'default_app.asar')).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  const runtime = join(resources, 'runtime-payload', 'weflow-lite-runtime-release.exe')
  const info = await lstat(runtime)
  if (!info.isFile() || info.isSymbolicLink() || info.size < 1) {
    throw new Error('LITE_RUNTIME_PAYLOAD_REJECTED')
  }
}
