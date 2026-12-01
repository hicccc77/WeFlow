import { lstat } from 'node:fs/promises'
import { dirname, isAbsolute, parse, resolve } from 'node:path'

const fail = (code: string): never => { throw new Error(`CHAT_EXPORT_REVEAL_${code}`) }
export async function revealChatExportDirectory(
  root: string,
  runId: string,
  ports: { check(): Promise<void>; reveal(path: string): void | Promise<void> }
): Promise<{ requested: true }> {
  if (typeof runId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(runId) || runId === '00000000-0000-0000-0000-000000000000') fail('REQUEST_INVALID')
  if (typeof root !== 'string' || !isAbsolute(root) || /[\x00-\x1f]/.test(root)) fail('ROOT_INVALID')
  const check = async () => { try { await ports.check() } catch { fail('NOT_ALLOWED') } }
  const directory = resolve(root)
  const target = resolve(directory, runId)
  if (dirname(target) !== directory) fail('PATH_INVALID')
  const paths: string[] = [target]
  let current = directory
  while (true) { paths.push(current); if (current === parse(current).root) break; current = dirname(current) }
  paths.reverse()
  const inspect = async () => {
    const identities: { dev: bigint; ino: bigint }[] = []
    for (const path of paths) {
      let stat
      try { stat = await lstat(path, { bigint: true }) } catch { return fail('DIRECTORY_UNAVAILABLE') }
      if (!stat.isDirectory() || stat.isSymbolicLink()) fail('DIRECTORY_INVALID')
      identities.push({ dev: stat.dev, ino: stat.ino })
    }
    return identities
  }
  await check()
  const before = await inspect()
  await check()
  const after = await inspect()
  if (before.some((identity, index) => identity.dev !== after[index].dev || identity.ino !== after[index].ino)) fail('DIRECTORY_CHANGED')
  await check()
  const final = await inspect()
  if (before.some((identity, index) => identity.dev !== final[index].dev || identity.ino !== final[index].ino)) fail('DIRECTORY_CHANGED')
  try { await ports.reveal(target) } catch { fail('REQUEST_FAILED') }
  return { requested: true }
}
