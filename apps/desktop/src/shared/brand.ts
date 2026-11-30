/**
 * WeFlow-Lite's app icon, one per theme: the pale steel-blue mark on light surfaces and the royal-blue
 * mark on dark ones. The title bar, setup, About and the splash window all load these files
 * (in the renderer's public folder): replace them there to rebrand.
 */
export const BRAND_LOGO_FILES = { light: 'brand/weflow-lite-logo-light.png', dark: 'brand/weflow-lite-logo-dark.png' } as const
export const PRODUCT_NAME = 'WeFlow-Lite'

export function brandLogoFile(theme: 'light' | 'dark'): string {
  return BRAND_LOGO_FILES[theme]
}
