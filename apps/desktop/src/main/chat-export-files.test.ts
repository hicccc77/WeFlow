import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chatExportSaveOptions, ChatExportReceipts } from './chat-export-files.ts'
import { CHAT_EXPORT_FORMATS } from '../shared/chat-export-formats.ts'
import { resolve, join } from 'node:path'

test('save dialog uses the same ten formats as export and keeps Chinese names', () => {
  for (const format of CHAT_EXPORT_FORMATS) {
    const options = chatExportSaveOptions(format.id, '我的好友')
    assert.equal(options.defaultPath, `我的好友.${format.extension}`)
    assert.deepEqual(options.filters, [{ name: format.name, extensions: [format.extension] }])
  }
})
test('default names are bounded filenames, not paths or Windows device names', () => {
  assert.equal(chatExportSaveOptions('xlsx', 'NUL').defaultPath, '聊天记录.xlsx')
  assert.equal(chatExportSaveOptions('xlsx', '').defaultPath, '聊天记录.xlsx')
  assert.equal(chatExportSaveOptions('xlsx', '  ..\\好友/记录:*  ').defaultPath, '.._好友_记录__.xlsx')
  assert.equal(Array.from(chatExportSaveOptions('json', '😀'.repeat(100)).defaultPath).length, 85)
  assert.throws(() => chatExportSaveOptions('exe', 'name'), /INVALID/)
  assert.throws(() => chatExportSaveOptions('json', {}), /INVALID/)
})
test('reveal receipts remain renderer-bound and available throughout large batches', () => {
  const receipts = new ChatExportReceipts()
  receipts.record(1, 'E:\\chat.xlsx')
  assert.equal(receipts.has(1, 'E:\\chat.xlsx'), true)
  assert.equal(receipts.has(2, 'E:\\chat.xlsx'), false)
  assert.equal(receipts.has(1, 'E:\\other.xlsx'), false)
  assert.equal(receipts.has(1, {}), false)
  for (let i = 0; i < 512; i++) receipts.record(1, `E:\\${i}.xlsx`)
  assert.equal(receipts.has(1, 'E:\\chat.xlsx'), true)
  receipts.clear(1)
  assert.equal(receipts.has(1, 'E:\\63.xlsx'), false)
})

test('an export job folder is a directory receipt of its renderer, apart from file receipts', () => {
  const receipts = new ChatExportReceipts(), folder = resolve('exports', 'WeFlow导出-20261006-120000')
  receipts.recordDirectory(1, folder)
  assert.equal(receipts.hasDirectory(1, folder), true)
  assert.equal(receipts.hasDirectory(2, folder), false)
  assert.equal(receipts.has(1, folder), false)
  assert.equal(receipts.hasDirectory(1, join(folder, '1-Alice')), false)
  receipts.record(1, join(folder, '1-Alice', 'Alice.html'))
  assert.equal(receipts.hasDirectory(1, join(folder, '1-Alice', 'Alice.html')), false)
  receipts.recordDirectory(1, 'C:\\a\0b')
  assert.equal(receipts.hasDirectory(1, 'C:\\a\0b'), false)
  receipts.clear(1)
  assert.equal(receipts.hasDirectory(1, folder), false)
})

test('unknown outcomes may inspect only dialog-approved targets and are cleared with their renderer', () => {
  const receipts = new ChatExportReceipts(), directory = resolve('exports'), file = join(directory, 'chat.xlsx')
  assert.equal(receipts.pendingDirectory(1, file), undefined)
  receipts.approveFile(1, file)
  assert.equal(receipts.pendingDirectory(1, file), directory)
  assert.equal(receipts.has(1, file), false)
  assert.equal(receipts.pendingDirectory(2, file), undefined)
  assert.equal(receipts.pendingDirectory(1, join(directory, 'other.xlsx')), undefined)
  receipts.approveDirectory(1, directory)
  assert.equal(receipts.pendingDirectory(1, join(directory, 'other.xlsx')), directory)
  assert.equal(receipts.pendingDirectory(1, join(directory, 'nested', 'chat.xlsx')), directory)
  assert.equal(receipts.pendingDirectory(1, join(directory + '-other', 'chat.xlsx')), undefined)
  assert.equal(receipts.pendingDirectory(1, join(directory, '..', 'outside.xlsx')), undefined)
  assert.equal(receipts.pendingDirectory(1, 'relative.xlsx'), undefined)
  receipts.clear(1)
  assert.equal(receipts.pendingDirectory(1, file), undefined)
})
