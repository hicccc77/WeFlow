/** Native Google account transport. This is an unofficial Antigravity integration. */
export const GOOGLE_ACCOUNT_KIND = 'google-antigravity' as const
export const GOOGLE_ACCOUNT_BASE_URL = 'https://daily-cloudcode-pa.googleapis.com'
export const GOOGLE_ACCOUNT_SCOPE = 'https://www.googleapis.com/auth/cloud-platform'

/** Versioned upstream protocol identity; no device fingerprints or account rotation. */
export const GOOGLE_ACCOUNT_USER_AGENT = 'antigravity/hub/2.24.0'
export interface GoogleRuntimeCredential { accessToken: string; projectId: string }

export function parseGoogleRuntimeCredential(value: string): GoogleRuntimeCredential {
  try {
    const row = JSON.parse(value) as GoogleRuntimeCredential
    if (Object.keys(row).sort().join() !== 'accessToken,projectId'
      || typeof row.accessToken !== 'string' || !/^[\x21-\x7e]{1,16384}$/.test(row.accessToken)
      || typeof row.projectId !== 'string' || !/^[a-zA-Z0-9._:-]{1,256}$/.test(row.projectId)) throw Error()
    return { accessToken: row.accessToken, projectId: row.projectId }
  } catch { throw Error('AGENT_GOOGLE_CREDENTIAL_INVALID') }
}
