export type MobilePairingState =
  | 'idle'
  | 'offered'
  | 'connecting'
  | 'connected'
  | 'verified'
  | 'error'

export type MobilePairingStatus = {
  detected: boolean
  usable: boolean
  enabled: boolean
  verified: boolean
  state: MobilePairingState
  address?: string
  qrSvg?: string
  displayCode?: string
  pairingId?: string
  expiresAtUnixMs?: number
  serverFingerprint?: string
  deviceFingerprint?: string
  channelId?: string
  capabilities: string[]
  errorCode?: string
}

export const MOBILE_REMOTE_CAPABILITIES = ['ping', 'status'] as const

export const MOBILE_PAIRING_IPC_CHANNELS = {
  create: 'weflow-lite:mobile-pairing:create',
  status: 'weflow-lite:mobile-pairing:status',
  cancel: 'weflow-lite:mobile-pairing:cancel'
} as const
