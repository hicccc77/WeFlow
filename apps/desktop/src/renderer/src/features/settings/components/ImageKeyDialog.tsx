import { PortalWindow } from '../../../components/window/PortalWindow'
import type { ImageMediaSettingsState } from '../../../image-media-settings'
import '../settings.css'
import { ImageMediaSettings } from './ImageMediaSettings'

/** Separate settings window for configuring an account's WeChat 4 image decryption key. */
export function ImageKeyDialog({ accountId, raise = 0, onStateChange, onClose }: {
  accountId: string
  raise?: number
  onStateChange?(state: ImageMediaSettingsState): void
  onClose(): void
}) {
  return <PortalWindow title="图片密钥设置" size={{ width: 620, height: 520 }} fit raise={raise} onClose={onClose}>
    <div className="settings-content" style={{ padding: 20 }}>
      <ImageMediaSettings accountId={accountId} onStateChange={onStateChange} />
    </div>
  </PortalWindow>
}
