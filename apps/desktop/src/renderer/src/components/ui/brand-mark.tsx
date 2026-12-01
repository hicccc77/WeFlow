import { useSyncExternalStore } from 'react'
import { brandLogoFile } from '../../../../shared/brand'
import { getAppearanceSnapshot, subscribeAppearance } from '../../appearance'

/** The WeFlow-Lite icon for the theme on screen; decorative, the visible name sits beside it. */
export function BrandMark({ className }: { className?: string }) {
  const { theme } = useSyncExternalStore(subscribeAppearance, getAppearanceSnapshot)
  return <img className={className} src={brandLogoFile(theme)} alt="" draggable={false} style={{ filter: 'var(--brand-filter)' }} />
}
