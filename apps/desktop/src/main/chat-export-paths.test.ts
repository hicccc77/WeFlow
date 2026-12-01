import assert from 'node:assert/strict'
import { test } from 'node:test'
import { batchChatExportPath } from '../shared/chat-export-files.ts'

test('batch filenames support directory roots and all desktop path styles', () => {
  assert.equal(batchChatExportPath('E:\\', 'id', '好友', 'xlsx', 0), 'E:\\0001-好友.xlsx')
  assert.equal(batchChatExportPath('E:/output/', 'id', '好友', 'html', 1), 'E:/output/0002-好友.html')
  assert.equal(batchChatExportPath('/', 'id', '好友', 'json', 0), '/0001-好友.json')
  assert.equal(batchChatExportPath('\\\\server\\share', 'id', '好友', 'weclone', 0), '\\\\server\\share\\0001-好友.csv')
})
test('duplicate names differ by frozen queue index and never become path segments', () => {
  const first = batchChatExportPath('/out', 'a', '../好友', 'txt', 0)
  const second = batchChatExportPath('/out', 'b', '../好友', 'txt', 1)
  assert.notEqual(first, second)
  assert.equal(first, '/out/0001-.._好友.txt')
  assert.equal(batchChatExportPath('/out', 'id', 'CON', 'txt', 0), '/out/0001-聊天记录.txt')
})
test('reject malformed folders and queue indices before exporting', () => {
  for (const directory of ['', 'relative', 'C:folder', '/out/../other', '/out\0bad']) assert.throws(() => batchChatExportPath(directory, 'id', 'name', 'xlsx', 0))
  for (const index of [-1, 0.5, NaN, 100001]) assert.throws(() => batchChatExportPath('/out', 'id', 'name', 'xlsx', index))
  assert.throws(() => batchChatExportPath('/out', '', 'name', 'xlsx', 0))
})
