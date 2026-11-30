import type { WeFlowLiteMessage } from '../../../../shared/bridge'

/** A legacy direction may be absent; the confirmed account identity still identifies its author. */
export function messageSide(message: Pick<WeFlowLiteMessage, 'direction' | 'senderId'>, selfUsername: string): 'in' | 'out' {
  return message.direction === 2 || Boolean(selfUsername && message.senderId === selfUsername && message.direction !== 3) ? 'out' : 'in'
}
