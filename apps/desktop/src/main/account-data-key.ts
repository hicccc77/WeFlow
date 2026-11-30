import { accountDataKeyRequest, accountDataKeyResponse, type AccountDataKey, type AccountDataKeyRequest } from '../shared/account-data-key.ts'

type KeyReadPort = {
  getApplicationLockStatus(): Promise<{ enabled: boolean; locked: boolean }>
  listAccounts(): Promise<Array<{ id: string; selected: boolean; handleGeneration: string }>>
  readAccountDataKey(request: AccountDataKeyRequest): Promise<AccountDataKey>
}

/** Settings-only maintenance read; intentionally independent of commercial or build-expiry gates. */
export async function readSettingsAccountDataKey(port: KeyReadPort, raw: unknown, assertCallerCurrent: () => void): Promise<AccountDataKey> {
  const request = accountDataKeyRequest(raw)
  let result: AccountDataKey | undefined
  const check = async () => {
    assertCallerCurrent()
    const lock = await port.getApplicationLockStatus()
    assertCallerCurrent()
    if (lock.enabled && lock.locked) throw new Error('ACCOUNT_DATA_KEY_APPLICATION_LOCKED')
    const accounts = await port.listAccounts()
    assertCallerCurrent()
    if (!accounts.some(account => account.id === request.accountId && account.selected && account.handleGeneration === request.accountGeneration)) throw new Error('ACCOUNT_DATA_KEY_ACCOUNT_CHANGED')
  }
  try {
    await check()
    result = accountDataKeyResponse(await port.readAccountDataKey(request), request)
    await check()
    return result
  } catch (reason) {
    if (result) result.value = ''
    const code = reason instanceof Error ? reason.message.match(/(?:ACCOUNT_DATA_KEY|SETTINGS_KEY|VAULT|SECURITY_HOST)_[A-Z_]+/)?.[0] : undefined
    throw new Error(code ?? 'ACCOUNT_DATA_KEY_READ_FAILED')
  }
}
