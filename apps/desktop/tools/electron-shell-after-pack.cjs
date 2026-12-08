const { join } = require('node:path')
const { lstat, unlink } = require('node:fs/promises')

module.exports = async context => {
  const platform = context.electronPlatformName || process.platform
  const productName = context.packager?.appInfo?.productFilename || 'WeFlow-Lite'
  const resources = platform === 'darwin'
    ? join(context.appOutDir, `${productName}.app`, 'Contents', 'Resources')
    : join(context.appOutDir, 'resources')
  await unlink(join(resources, 'default_app.asar')).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  const runtimeName = platform === 'win32'
    ? 'weflow-lite-runtime-release.exe'
    : 'weflow-lite-runtime-release'
  const runtime = join(resources, 'runtime-payload', runtimeName)
  const info = await lstat(runtime)
  if (!info.isFile() || info.isSymbolicLink() || info.size < 1) {
    throw new Error('LITE_RUNTIME_PAYLOAD_REJECTED')
  }
}
