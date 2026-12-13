import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCipheriv, createHash, randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { dirname, join, parse, resolve } from 'node:path'
import * as fs from 'node:fs/promises'
import { ACCOUNT_DISCOVERY_LIMITS, accountDirectoryDialogStart, chooseAccountDataDirectory, defaultAccountDataRoots, detectAccountDataSources, resolveWechatConfiguredRoot, validateAccountDirectoryPath } from './account-discovery.ts'
import type { AccountDiscoveryContext } from './account-discovery.ts'
import { superFastHash } from './wechat-login-avatar.ts'

async function fixture(run: (root: string, context: AccountDiscoveryContext) => Promise<void>): Promise<void> {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'alpha-account-discovery-')))
  const context = { platform: process.platform, home: join(root, 'home'), documents: join(root, 'documents'), appData: join(root, 'app-data') }
  try {
    await Promise.all([context.home, context.documents, context.appData].map((path) => fs.mkdir(path)))
    await run(root, context)
  } finally { await fs.rm(root, { recursive: true, force: true }) }
}

async function account(path: string): Promise<string> {
  const database = join(path, 'db_storage', 'session', 'session.db')
  await fs.mkdir(dirname(database), { recursive: true })
  // Deliberately not a database: discovery may inspect metadata, never decode it.
  await fs.writeFile(database, 'opaque bytes which discovery must not read')
  return database
}

test('platform defaults are bounded Weixin locations, not whole disks or recursive user scans', () => {
  const windows = defaultAccountDataRoots({ platform: 'win32', home: 'C:\\Users\\demo', documents: 'D:\\Redirected Documents', appData: 'C:\\AppData' })
  assert.ok(windows.includes('D:\\Redirected Documents\\xwechat_files'))
  assert.ok(windows.includes('C:\\Users\\demo\\WeChat Files'))
  assert.equal(windows.includes('C:\\'), false)
  const mac = defaultAccountDataRoots({ platform: 'darwin', home: '/Users/demo', documents: '/Users/demo/Documents', appData: '/Users/demo/Library/Application Support' })
  assert.ok(mac.includes('/Users/demo/Library/Containers/com.tencent.xinWeChat/Data/Documents/xwechat_files'))
  const linux = defaultAccountDataRoots({ platform: 'linux', home: '/home/demo', documents: '/home/demo/Documents', appData: '/home/demo/.config' })
  assert.ok(linux.includes('/home/demo/.xwechat/xwechat_files'))
  assert.ok(linux.includes('/home/demo/Documents/WeChat_Data/xwechat_files'))
  assert.ok([...windows, ...mac, ...linux].every((path) => path.length > 8))
})

test('the macOS directory chooser starts in the hidden WeChat container; elsewhere it keeps its default', () => {
  assert.equal(accountDirectoryDialogStart('darwin', '/Users/demo'), '/Users/demo/Library/Containers/com.tencent.xinWeChat/Data/Documents/xwechat_files')
  assert.equal(accountDirectoryDialogStart('win32', 'C:\\Users\\demo'), undefined)
  assert.equal(accountDirectoryDialogStart('linux', '/home/demo'), undefined)
})

test('detects custom account names and db_storage from metadata without opening any database or deeper tree', async () => {
  await fixture(async (_root, context) => {
    const source = join(context.documents, 'xwechat_files')
    const database = await account(join(source, 'custom-name'))
    await account(join(source, 'wxid_plain'))
    await account(join(source, 'unrelated', 'too-deep'))
    const before = await fs.stat(database, { bigint: true })
    const opened: string[] = []
    const result = await detectAccountDataSources(context, { ...fs, open: async (...args) => {
      opened.push(String(args[0])); throw new Error('UNEXPECTED_FILE_CONTENT_READ')
    } })
    assert.deepEqual(result.candidates.map((item) => item.accountDirectory).sort(), ['custom-name', 'wxid_plain'])
    assert.deepEqual(opened, [])
    assert.ok(result.candidates.every((item) => item.detected && !item.usable && !item.enabled && !item.verified))
    assert.equal(result.truncated, false)
    const after = await fs.stat(database, { bigint: true })
    assert.equal(after.mtimeNs, before.mtimeNs)
    assert.equal(after.size, before.size)
  })
})

// The documented global_config layout: u32 length, AES-128-CFB body with the
// public constant key, IV at bytes 12..28 of the sibling .crc file.
async function globalConfig(source: string, entries: Array<[string, string]>): Promise<void> {
  const varint = (value: number) => { const bytes: number[] = []; let v = value; while (v >= 0x80) { bytes.push((v & 0x7f) | 0x80); v >>>= 7 } bytes.push(v); return Buffer.from(bytes) }
  const body = Buffer.concat(entries.map(([key, value]) => {
    const inner = Buffer.concat([varint(Buffer.byteLength(value)), Buffer.from(value, 'utf8')])
    return Buffer.concat([varint(Buffer.byteLength(key)), Buffer.from(key, 'utf8'), varint(inner.length), inner])
  }))
  const header = Buffer.alloc(4)
  const plain = Buffer.concat([header, body])
  header.writeUInt32LE(plain.length, 0)
  const meta = Buffer.alloc(28)
  randomBytes(16).copy(meta, 12)
  const cipher = createCipheriv('aes-128-cfb', Buffer.from('xwechat_crypt_ke', 'utf8'), meta.subarray(12, 28))
  cipher.setAutoPadding(false)
  const config = join(source, 'all_users', 'config', 'global_config')
  await fs.mkdir(dirname(config), { recursive: true })
  await fs.writeFile(config, Buffer.concat([header, cipher.update(plain), cipher.final()]))
  await fs.writeFile(`${config}.crc`, meta)
}

test('candidates carry the stored avatar of each account and the nickname of the latest login only', async () => {
  await fixture(async (_root, original) => {
    // The avatar read refuses redirected paths, and macOS temp is a symlink.
    const context = { ...original, documents: await fs.realpath(original.documents) }
    const source = join(context.documents, 'xwechat_files')
    const jpeg = (tag: string) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(tag)])
    const avatar = async (username: string, bytes: Buffer) => {
      const directory = join(source, 'all_users', 'head_imgs', String(superFastHash(Buffer.from(username, 'utf8'))))
      await fs.mkdir(directory, { recursive: true })
      await fs.writeFile(join(directory, '1'), bytes)
    }
    const databases = [await account(join(source, 'wxid_latest_a1b2')), await account(join(source, 'wxid_other_c3d4')), await account(join(source, 'never_signed_in'))]
    await avatar('wxid_latest', jpeg('latest'))
    await avatar('wxid_other', jpeg('other'))
    await globalConfig(source, [['mmkv_key_user_name', 'wxid_latest'], ['mmkv_key_nick_name', ' 合成\u0007昵称 '], ['mmkv_key_head_img_url', 'https://wx.qlogo.cn/mmhead/synthetic/132']])
    const opened: string[] = []
    const result = await detectAccountDataSources(context, { ...fs, open: async (...args) => { opened.push(String(args[0])); return fs.open(...args) } })
    const byDirectory = Object.fromEntries(result.candidates.map((item) => [item.accountDirectory, item]))
    assert.deepEqual(Object.keys(byDirectory).sort(), ['never_signed_in', 'wxid_latest_a1b2', 'wxid_other_c3d4'])
    assert.equal(byDirectory.wxid_latest_a1b2.wxid, 'wxid_latest')
    assert.equal(byDirectory.wxid_latest_a1b2.nickname, '合成昵称')
    assert.equal(byDirectory.wxid_latest_a1b2.avatarDataUrl, `data:image/jpeg;base64,${jpeg('latest').toString('base64')}`)
    assert.equal(byDirectory.wxid_other_c3d4.wxid, 'wxid_other')
    assert.equal(byDirectory.wxid_other_c3d4.nickname, undefined)
    assert.equal(byDirectory.wxid_other_c3d4.avatarDataUrl, `data:image/jpeg;base64,${jpeg('other').toString('base64')}`)
    assert.equal(byDirectory.never_signed_in.wxid, 'never_signed_in')
    assert.equal(byDirectory.never_signed_in.nickname, undefined)
    assert.equal(byDirectory.never_signed_in.avatarDataUrl, undefined)
    assert.ok(result.candidates.every((item) => item.detected && !item.usable && !item.enabled && !item.verified))
    assert.equal(opened.length, 2)
    assert.ok(opened.every((path) => path.includes(join('all_users', 'head_imgs'))), 'only the stored avatars are opened')
    assert.ok(databases.every((database) => !opened.includes(database)))
    // The explicit chooser describes the folder the same way.
    const chosen = await chooseAccountDataDirectory(async () => join(source, 'wxid_latest_a1b2'))
    assert.equal(chosen.detection?.candidates[0]?.nickname, '合成昵称')
    assert.equal(chosen.detection?.candidates[0]?.avatarDataUrl, byDirectory.wxid_latest_a1b2.avatarDataUrl)
  })
})

test('Windows config path uses only the named small ini and respects UTF-16 and Documents tokens', async () => {
  await fixture(async (root, original) => {
    const context = { ...original, platform: 'win32' as const }
    const customParent = join(root, 'custom-weixin-home')
    await account(join(customParent, 'xwechat_files', 'from-config'))
    const config = join(context.appData, 'Tencent', 'xwechat', 'config', `${createHash('md5').update('KEY_LAST_XWEACHAT_FILE_DIR').digest('hex')}.ini`)
    await fs.mkdir(dirname(config), { recursive: true })
    await fs.writeFile(config, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(customParent, 'utf16le')]))
    await fs.writeFile(join(dirname(config), 'unrelated.ini'), 'ignored')
    const opened: string[] = []
    const result = await detectAccountDataSources(context, { ...fs, open: async (...args) => {
      opened.push(String(args[0])); return fs.open(...args)
    } })
    assert.deepEqual(opened, [config])
    assert.equal(result.candidates[0]?.accountDirectory, 'from-config')
    assert.equal(result.candidates[0]?.origin, 'wechat-config')
    assert.equal(resolveWechatConfiguredRoot('MyDocument:', context.documents), join(context.documents, 'xwechat_files'))
    assert.equal(resolveWechatConfiguredRoot('MyDocument:32773', context.documents), join(context.documents, 'xwechat_files'))
    assert.throws(() => resolveWechatConfiguredRoot('MyDocument:0', context.documents), /SOURCE_CONFIG_INVALID/)
    const volume = parse(resolve(root)).root
    assert.equal(resolveWechatConfiguredRoot(volume, context.documents), join(volume, 'xwechat_files'))
  })
})

test('macOS discovery enumerates only recognized version directories before account layouts', async () => {
  await fixture(async (_root, original) => {
    const context = { ...original, platform: 'darwin' as const }
    const support = join(context.home, 'Library/Containers/com.tencent.xinWeChat/Data/Library/Application Support/com.tencent.xinWeChat')
    await account(join(support, '2.0b4.0.9', 'mac-account'))
    await account(join(support, 'unrelated', 'not-an-account-source'))
    const result = await detectAccountDataSources(context)
    assert.deepEqual(result.candidates.map((item) => item.accountDirectory), ['mac-account'])
  })
})

test('a moved data root behind a link is reported at its real path; child links and hard links are skipped', async () => {
  await fixture(async (root, context) => {
    const target = join(root, 'outside-defaults')
    const database = await account(join(target, 'moved'))
    const realTarget = await fs.realpath(target)
    const source = join(context.documents, 'xwechat_files')
    await fs.symlink(target, source, process.platform === 'win32' ? 'junction' : 'dir')
    let result = await detectAccountDataSources(context)
    assert.deepEqual(result.candidates.map((item) => item.path), [join(realTarget, 'moved', 'db_storage')])
    assert.deepEqual(result.diagnostics, [])
    // Choosing the link itself, or a folder beneath it, yields the same real directory.
    for (const chosen of [source, join(source, 'moved')]) {
      const selection = await chooseAccountDataDirectory(async () => chosen)
      assert.equal(selection.path, join(realTarget, ...(chosen === source ? [] : ['moved'])))
      assert.deepEqual(selection.detection?.candidates.map((item) => item.path), [join(realTarget, 'moved', 'db_storage')])
    }
    await fs.unlink(source)
    await fs.mkdir(source)
    await fs.symlink(join(target, 'moved'), join(source, 'linked-account'), process.platform === 'win32' ? 'junction' : 'dir')
    const linkedDatabase = join(source, 'hard-linked', 'db_storage', 'session', 'session.db')
    await fs.mkdir(dirname(linkedDatabase), { recursive: true })
    await fs.link(database, linkedDatabase)
    result = await detectAccountDataSources(context)
    assert.equal(result.candidates.length, 0)
    assert.ok(result.diagnostics.includes('SOURCE_LINK_SKIPPED'))
  })
})

test('directory and result caps report truncation instead of implying a complete scan', async () => {
  await fixture(async (_root, context) => {
    const source = join(context.documents, 'xwechat_files')
    await fs.mkdir(source)
    for (let index = 0; index <= ACCOUNT_DISCOVERY_LIMITS.entriesPerDirectory; index++) await fs.mkdir(join(source, `empty-${index}`))
    const result = await detectAccountDataSources(context)
    assert.equal(result.truncated, true)
    assert.ok(result.visitedEntries <= ACCOUNT_DISCOVERY_LIMITS.entries)
    assert.ok(result.checkedRoots <= ACCOUNT_DISCOVERY_LIMITS.roots)
    assert.equal(result.candidates.length, 0)
  })
  await fixture(async (_root, context) => {
    const source = join(context.documents, 'xwechat_files')
    for (let index = 0; index <= ACCOUNT_DISCOVERY_LIMITS.candidates; index++) await account(join(source, `account-${index}`))
    const result = await detectAccountDataSources(context)
    assert.equal(result.candidates.length, ACCOUNT_DISCOVERY_LIMITS.candidates)
    assert.equal(result.truncated, true)
  })
})

test('cancelled chooser does not inspect files; chosen storage still requires explicit connection later', async () => {
  const canceled = await chooseAccountDataDirectory(async () => null, { ...fs, lstat: (() => { throw new Error('unexpected metadata access') }) as typeof fs.lstat })
  assert.deepEqual(canceled, { canceled: true })
  await fixture(async (root, context) => {
    const database = await account(join(root, 'chosen'))
    const storage = dirname(dirname(database))
    const result = await chooseAccountDataDirectory(async () => storage)
    assert.equal(result.canceled, false)
    assert.equal(result.path, await fs.realpath(storage))
    assert.equal(result.detection?.candidates[0]?.verified, false)
    assert.equal(result.detection?.candidates[0]?.origin, 'user-selection')
    assert.equal(result.detection?.candidates[0]?.accountDirectory, 'chosen')
    await assert.rejects(() => chooseAccountDataDirectory(async () => context.appData), /SOURCE_LAYOUT_NOT_FOUND/)
  })
})

test('rejects network, device, traversal, relative and volume-root scan paths', () => {
  for (const path of ['relative', '\\\\server\\share\\xwechat_files', '\\\\?\\C:\\data', '//host/share/data', 'C:\\data\\..\\other', parse(resolve(tmpdir())).root, `${tmpdir()}\u0000`]) {
    assert.throws(() => validateAccountDirectoryPath(path), /SOURCE_(?:PATH_INVALID|ROOT_TOO_BROAD)/)
  }
})

test('a directory identity change discards candidates collected from that root', async () => {
  await fixture(async (_root, context) => {
    const source = join(context.documents, 'xwechat_files')
    const database = await account(join(source, 'race-account'))
    let fileStats = 0
    const realLstat = fs.lstat
    const io = { ...fs, lstat: (async (path: Parameters<typeof fs.lstat>[0], options: Parameters<typeof fs.lstat>[1]) => {
      const stat = await realLstat(path, options)
      if (String(path) === database) fileStats++
      if (String(path) === source && fileStats >= 2) {
        const changed = Object.create(stat)
        Object.defineProperty(changed, 'ino', { value: typeof stat.ino === 'bigint' ? stat.ino + 1n : stat.ino + 1 })
        return changed
      }
      return stat
    }) as typeof fs.lstat }
    const result = await detectAccountDataSources(context, io)
    assert.equal(result.candidates.length, 0)
    assert.ok(result.diagnostics.includes('SOURCE_DIRECTORY_CHANGED'))
  })
})

test('renderer exposes only no-argument detection and an explicit system directory chooser', async () => {
  const preload = await fs.readFile(new URL('../preload/index.ts', import.meta.url), 'utf8')
  const main = await fs.readFile(new URL('./index.ts', import.meta.url), 'utf8')
  assert.match(preload, /detectDataSources: \(\) => ipcRenderer\.invoke\(IPC_CHANNELS\.detectAccountDataSources\)/)
  assert.match(preload, /chooseDatabaseDirectory: \(\) => ipcRenderer\.invoke\(IPC_CHANNELS\.chooseAccountDataDirectory\)/)
  assert.match(main, /IPC_CHANNELS\.detectAccountDataSources, async \(event\) => \{\s+await checkAccountDiscoveryAccess\(event\)/)
  assert.match(main, /title: '选择微信数据库目录[^']*', properties: \['openDirectory'\]/)
  assert.match(main, /if \(accountDirectoryDialogs\.has\(event\.sender\.id\)\)/)
  const wizard = await fs.readFile(new URL('../renderer/src/components/OnboardingWizard.tsx', import.meta.url), 'utf8')
  assert.match(wizard, /连接微信/)
  assert.match(wizard, /chooseDatabaseDirectory/)
  assert.match(wizard, /connectOnboardingAccount/)
  assert.match(wizard, /id="database-key-help"/)
  assert.doesNotMatch(wizard, /function EnvironmentStep|function IntegrationsStep/)
})
