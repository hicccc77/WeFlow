const rejected = () => Error('AGENT_PRIVATE_OPERATION_REJECTED')
type Request = { op: string; [key: string]: unknown }

export const callAgentSecurity = <T>(_request: Request): Promise<T> => Promise.reject(rejected())
export const closeAgentSecurity = (): void => undefined

export function beginProviderLogin(): Promise<{ state: string; nonce: string; verifier: string; challenge: string }> {
  return callAgentSecurity({ op: 'start-login' })
}

export async function matchAgentSecret(_supplied: string, _candidates: string[]): Promise<number | null> {
  return null
}

export function verifyWebAccount(account: unknown): Promise<boolean> {
  return callAgentSecurity({ op: 'web-account', account })
}

export function allowsProviderAccess(provider: string | undefined, scopes: string[]): Promise<boolean> {
  return callAgentSecurity({ op: 'provider-scope', provider, scopes })
}
