export type AccountDataKeyKind = 'database' | 'image_aes' | 'image_xor'
export type AccountDataKeyRequest = { accountId: string; accountGeneration: string; keyKind: AccountDataKeyKind }
/** `text` is the image AES key as its 16 characters, the form WeFlow/密语/WCD show; `hex` covers non-printable keys. */
export type AccountDataKey = AccountDataKeyRequest & { encoding: 'hex' | 'hex-byte' | 'text'; value: string }

export function accountDataKeyRequest(value: unknown): AccountDataKeyRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('ACCOUNT_DATA_KEY_REQUEST_INVALID')
  const input = value as Record<string, unknown>
  if (Object.keys(input).some(key => !['accountId', 'accountGeneration', 'keyKind'].includes(key))
    || typeof input.accountId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(input.accountId)
    || input.accountId === '00000000-0000-0000-0000-000000000000'
    || typeof input.accountGeneration !== 'string' || !/^(0|[1-9][0-9]{0,19})$/.test(input.accountGeneration)
    || BigInt(input.accountGeneration) > 18446744073709551615n
    || !['database', 'image_aes', 'image_xor'].includes(String(input.keyKind))) throw new Error('ACCOUNT_DATA_KEY_REQUEST_INVALID')
  return { accountId: input.accountId, accountGeneration: input.accountGeneration, keyKind: input.keyKind as AccountDataKeyKind }
}

export function accountDataKeyResponse(value: unknown, request: AccountDataKeyRequest): AccountDataKey {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('ACCOUNT_DATA_KEY_RESPONSE_INVALID')
  const reply = value as Record<string, unknown>
  const text = typeof reply.value === 'string' ? reply.value : ''
  const validValue = request.keyKind === 'database' ? reply.encoding === 'hex' && /^[a-f0-9]{64}$/i.test(text)
    : request.keyKind === 'image_xor' ? reply.encoding === 'hex-byte' && /^0x[0-9A-F]{2}$/i.test(text)
      : reply.encoding === 'text' ? /^[\x21-\x7e]{16}$/.test(text) : reply.encoding === 'hex' && /^[a-f0-9]{32}$/i.test(text)
  if (reply.accountId !== request.accountId || reply.accountGeneration !== request.accountGeneration || reply.keyKind !== request.keyKind
    || !validValue) throw new Error('ACCOUNT_DATA_KEY_RESPONSE_INVALID')
  return { ...request, encoding: reply.encoding as AccountDataKey['encoding'], value: reply.value as string }
}
