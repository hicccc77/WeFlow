import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { AccountDataSourceCandidate } from '../../shared/account-discovery.ts'
import type { WeFlowLiteAccount } from '../../shared/bridge'
import { detectedAccountChoices, savedAccountChoices } from './onboarding-accounts.ts'

const AVATAR = 'data:image/jpeg;base64,/9j/4AAQ'
const now = new Date(2026, 9, 13, 15, 0)
const at = (...parts: [number, number, number, number?, number?]) => String(new Date(...parts).getTime())

const candidate = (accountDirectory: string, extra: Partial<AccountDataSourceCandidate> = {}): AccountDataSourceCandidate => ({
  path: `/data/${accountDirectory}/db_storage`, accountDirectory, origin: 'default', layout: 'wechat-v4-session',
  detected: true, usable: false, enabled: false, verified: false, ...extra
})
const account = (id: string, subjectId: string): WeFlowLiteAccount => ({ id, subjectId, displayName: subjectId } as WeFlowLiteAccount)

test('detected accounts are listed most recently used first with a readable time', () => {
  const choices = detectedAccountChoices([
    candidate('no_time'),
    candidate('last_year', { lastActiveUnixMs: at(2025, 11, 5, 9, 30) }),
    candidate('wxid_today_a1b2', { lastActiveUnixMs: at(2026, 9, 13, 14, 52) }),
    candidate('this_year', { lastActiveUnixMs: at(2026, 9, 4, 0, 23) }),
    candidate('yesterday', { lastActiveUnixMs: at(2026, 9, 12, 23, 59) }),
    candidate('also_no_time', { lastActiveUnixMs: 'not-a-number' })
  ], now)
  assert.deepEqual(choices.map(choice => [choice.name, choice.lastUsed]), [
    ['wxid_today_a1b2', '最近使用 今天 14:52'],
    ['yesterday', '最近使用 昨天'],
    ['this_year', '最近使用 10/4'],
    ['last_year', '最近使用 2025/12/5'],
    ['no_time', undefined],
    ['also_no_time', undefined]
  ])
  assert.equal(choices[0].value, '/data/wxid_today_a1b2/db_storage')
})

test('a nickname leads and keeps the folder beside it; only local image data is shown as an avatar', () => {
  const [named, plain, remote, script] = detectedAccountChoices([
    candidate('wxid_latest_a1b2', { wxid: 'wxid_latest', nickname: '合成昵称', avatarDataUrl: AVATAR }),
    candidate('wxid_other_c3d4', { wxid: 'wxid_other', avatarDataUrl: AVATAR }),
    candidate('remote', { avatarDataUrl: 'https://wx.qlogo.cn/mmhead/synthetic/132' }),
    candidate('script', { avatarDataUrl: 'data:text/html;base64,PHNjcmlwdD4=' })
  ], now)
  assert.deepEqual(named, { value: '/data/wxid_latest_a1b2/db_storage', name: '合成昵称', folder: 'wxid_latest_a1b2', lastUsed: undefined, avatar: AVATAR })
  assert.deepEqual(plain, { value: '/data/wxid_other_c3d4/db_storage', name: 'wxid_other_c3d4', folder: undefined, lastUsed: undefined, avatar: AVATAR })
  assert.equal(remote.avatar, undefined)
  assert.equal(script.avatar, undefined)
})

test('saved accounts take the avatar and nickname of the detected folder of the same WeChat account', () => {
  const detected = [
    candidate('wxid_latest_a1b2', { wxid: 'wxid_latest', nickname: '合成昵称', avatarDataUrl: AVATAR }),
    candidate('custom_name_c3d4', { avatarDataUrl: AVATAR })
  ]
  assert.deepEqual(savedAccountChoices([account('one', 'wxid_latest_a1b2'), account('two', 'custom_name_c3d4'), account('three', 'wxid_gone_e5f6'), account('four', '')], detected), [
    { value: 'one', name: '合成昵称', folder: 'wxid_latest_a1b2', avatar: AVATAR },
    { value: 'two', name: 'custom_name_c3d4', folder: undefined, avatar: AVATAR },
    { value: 'three', name: 'wxid_gone_e5f6', folder: undefined, avatar: undefined },
    { value: 'four', name: '', folder: undefined, avatar: undefined }
  ])
})

test('setup uses explicit account radios and the shared select for saved accounts', () => {
  const wizard = readFileSync(new URL('./components/OnboardingWizard.tsx', import.meta.url), 'utf8')
  assert.match(wizard, /<OnboardingAccountList choices=\{detected\}/)
  assert.match(wizard, /\.\.\.saved\.map\(accountOption\)\]\} renderValue=\{accountValue\(saved\)\}/)
  const select = readFileSync(new URL('./components/ui/select/Select.tsx', import.meta.url), 'utf8')
  assert.match(select, /option\.leading && <span className="ui-select-option-leading" aria-hidden="true">/)
})
