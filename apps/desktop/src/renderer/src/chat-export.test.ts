import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CHAT_EXPORT_FORMATS, chatExportRequest, chatExportError } from './chat-export.ts'

test('all ten engine formats have concrete file extensions and Chinese labels', () => {
  assert.equal(CHAT_EXPORT_FORMATS.length, 10)
  assert.equal(new Set(CHAT_EXPORT_FORMATS.map((format) => format.id)).size, 10)
  for (const format of CHAT_EXPORT_FORMATS) {
    assert.equal(chatExportRequest('account', 'room', format.id, `E:\\导出\\聊天.${format.extension}`).format, format.id)
    assert.ok(format.description.length > 0)
  }
  assert.equal(CHAT_EXPORT_FORMATS.find((format) => format.id === 'weclone')?.extension, 'csv')
})

test('request binds the selected account and full conversation, not the displayed message page', () => {
  assert.deepEqual(chatExportRequest('a', 'room@chatroom', 'xlsx', '  E:\\导出\\聊天.xlsx  '), {
    accountId: 'a', conversationId: 'room@chatroom', format: 'xlsx', destinationPath: 'E:\\导出\\聊天.xlsx'
  })
  assert.equal(chatExportRequest('a', 'b', 'json', '/tmp/chat.json').destinationPath, '/tmp/chat.json')
  assert.equal(chatExportRequest('a', 'b', 'html', '\\\\server\\share\\chat.html').format, 'html')
})

test('rejects missing selection, relative directories, invalid format and mismatched extension', () => {
  for (const path of ['', 'chat.xlsx', 'E:chat.xlsx', 'E:\\out\\', 'E:\\out\\..\\chat.xlsx', 'E:\\chat.txt', 'E:\\chat\u0000.xlsx']) {
    assert.throws(() => chatExportRequest('a', 'b', 'xlsx', path))
  }
  assert.throws(() => chatExportRequest('', 'b', 'xlsx', 'E:\\chat.xlsx'))
  assert.throws(() => chatExportRequest('a', '', 'xlsx', 'E:\\chat.xlsx'))
  assert.throws(() => chatExportRequest('a', 'b', 'invented', 'E:\\chat.xlsx'))
})

test('timeout feedback does not imply backend cancellation; filesystem errors remain actionable', () => {
  assert.match(chatExportError(new Error('ENGINE_TIMEOUT')), /后台可能仍在处理/)
  assert.match(chatExportError(new Error('file already_exists')), /新的文件名/)
  assert.equal(chatExportError(new Error('ACCOUNT_NOT_READY')), 'ACCOUNT_NOT_READY')
})
