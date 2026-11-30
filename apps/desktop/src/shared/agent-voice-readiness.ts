import type { WeFlowLiteVoiceModelReadiness } from './bridge'

/** Inspect the requested device; a working CPU runtime does not establish CUDA readiness. */
export function agentVoiceDeviceReady(status: WeFlowLiteVoiceModelReadiness, device: 'cpu' | 'cuda'): boolean {
  if (device === 'cpu') return status.runtimeReady
  return status.backend === 'faster-whisper'
    ? Boolean(status.cuda && !status.cuda.errorCode && (status.cuda.deviceCount ?? 0) > 0)
    : Boolean(status.sherpaCuda?.runtimeReady)
}
