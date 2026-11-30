import { join } from 'node:path'

export interface AiStudioRuntimeImages {
  nativeImageId: string
  browserImageId: string
}

export interface AiStudioRuntimeRoots {
  native: string
  browser: string
}

export function aiStudioRuntimeRoots(root: string): AiStudioRuntimeRoots {
  return { native: join(root, 'agent-google-native-images'), browser: join(root, 'agent-google-browser-images') }
}

export function aiStudioBrowserFile(): string {
  return process.platform === 'win32' ? 'camoufox.exe'
    : process.platform === 'darwin' ? 'Camoufox.app/Contents/MacOS/camoufox' : 'camoufox-bin'
}
