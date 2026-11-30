/** Only the account providers' authorization pages may reach the system browser.
 * Keep this boundary shared by production wiring and OAuth integration tests.
 */
export function createAgentAuthBrowser(openExternal: (url: string) => Promise<void>): (url: string) => Promise<void> {
  return async value => {
    let url: URL
    try {
      if (value.length > 16_384 || /[\u0000-\u0020\u007f]/.test(value)) throw Error()
      url = new URL(value)
      const authorized = url.origin === 'https://auth.openai.com' && url.pathname === '/api/accounts/authorize'
        || url.origin === 'https://accounts.google.com' && url.pathname === '/o/oauth2/v2/auth'
      if (!authorized || url.username || url.password || url.hash) throw Error()
    } catch { throw Error('AGENT_AUTH_BROWSER_URL_INVALID') }
    await openExternal(url.href)
  }
}
