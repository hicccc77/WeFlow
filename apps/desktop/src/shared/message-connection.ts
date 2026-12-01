/** Only a definite rejection of this login invalidates a connection.
 * A timeout, lost receipt or rejection of the message itself does not. */
export function rejectedMessageLogin(code: string): boolean {
  return ['WXPROTO_MATERIAL_STALE', 'WXPROTO_SESSION_REJECTED', 'WXPROTO_SESSION_EXPIRED', 'WXPROTO_PROFILE_ACCOUNT_MISMATCH'].includes(code)
}
