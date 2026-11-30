/** Missing hashed modules cannot recover by importing the same cached URL again. */
export function pageResourceUnavailable(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  return /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed|failed to load module script|unable to preload css/i.test(message)
}

export function retryPageLoad(error: unknown, remount: () => void, reload: () => void): void {
  if (pageResourceUnavailable(error)) reload()
  else remount()
}
