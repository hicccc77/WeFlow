// WeChat 4.x stores the logged-in account identity in
// <xwechat_files>/all_users/config/global_config (AES-128-CFB with the public
// constant key, IV in the sibling .crc file, MMKV varint KV payload). Bounded
// local-only read of that documented layout. Never logs or forwards fields.

import { createDecipheriv } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'

const CONFIG_KEY = Buffer.from('xwechat_crypt_ke', 'utf8')
const MAX_CONFIG_BYTES = 256 * 1024
const MAX_META_BYTES = 4096

export type WeChatGlobalAccount = { wxid: string; nickname: string; avatarUrl: string }

function readVarint(data: Buffer, pos: number): [number, number] {
  let value = 0
  let shift = 0
  while (pos < data.length && shift < 32) {
    const byte = data[pos++]
    value += (byte & 0x7f) * 2 ** shift
    if (byte < 0x80) break
    shift += 7
  }
  return [value, pos]
}

function decodeValue(payload: Buffer): string {
  if (payload.length === 0) return ''
  const [innerLength, offset] = readVarint(payload, 0)
  if (offset > 0 && offset + innerLength === payload.length) {
    return payload.subarray(offset).toString('utf8')
  }
  if (payload.length === 1) return String(payload[0])
  return payload.toString('hex')
}

function parseMmkv(data: Buffer): Record<string, string> {
  const kv: Record<string, string> = {}
  let end = data.length
  if (data.length >= 8) {
    const liveSize = data.readUInt32LE(0)
    if (liveSize > 0 && 4 + liveSize <= data.length) end = 4 + liveSize
  }
  let pos = 4
  while (pos < end) {
    const [keyLength, afterKeyLength] = readVarint(data, pos)
    pos = afterKeyLength
    if (keyLength <= 0 || pos + keyLength > end) break
    const key = data.subarray(pos, pos + keyLength).toString('utf8', 0, 128)
    pos += keyLength
    const [valueLength, afterValueLength] = readVarint(data, pos)
    pos = afterValueLength
    if (valueLength < 0 || pos + valueLength > end) break
    const payload = data.subarray(pos, pos + valueLength)
    pos += valueLength
    if (valueLength === 0) delete kv[key]
    else kv[key] = decodeValue(payload)
  }
  return kv
}

export function parseGlobalConfigBuffers(raw: Buffer, meta: Buffer): WeChatGlobalAccount | null {
  if (raw.length < 8 || raw.length > MAX_CONFIG_BYTES || meta.length < 28) return null
  const dataLength = raw.readUInt32LE(0)
  if (dataLength <= 0 || 4 + dataLength > raw.length) return null
  let plain: Buffer
  try {
    const decipher = createDecipheriv('aes-128-cfb', CONFIG_KEY, meta.subarray(12, 28))
    decipher.setAutoPadding(false)
    plain = Buffer.concat([decipher.update(raw.subarray(4, 4 + dataLength)), decipher.final()])
  } catch {
    return null
  }
  const kv = parseMmkv(plain)
  const wxid = kv['mmkv_key_user_name'] ?? ''
  const nickname = kv['mmkv_key_nick_name'] ?? ''
  const avatar = kv['mmkv_key_head_img_url'] ?? ''
  if (!wxid && !nickname) return null
  return { wxid, nickname, avatarUrl: avatar }
}

export async function readWeChatGlobalAccount(rootPath: string): Promise<WeChatGlobalAccount | null> {
  const configPath = join(rootPath, 'all_users', 'config', 'global_config')
  const metaPath = configPath + '.crc'
  try {
    const [configStat, metaStat] = await Promise.all([lstat(configPath), lstat(metaPath)])
    if (!configStat.isFile() || configStat.isSymbolicLink() || configStat.size <= 8 || configStat.size > MAX_CONFIG_BYTES) return null
    if (!metaStat.isFile() || metaStat.isSymbolicLink() || metaStat.size < 28 || metaStat.size > MAX_META_BYTES) return null
    const [raw, meta] = await Promise.all([readFile(configPath), readFile(metaPath)])
    return parseGlobalConfigBuffers(raw, meta)
  } catch {
    return null
  }
}
