/** Public WeChat avatar CDN URLs only. Shared by Renderer selection and Main enforcement. */
export function allowedAvatarUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2048) return undefined
  let url: URL
  try { url = new URL(value) } catch { return undefined }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port
    || !/(^|\.)(qlogo|qpic)\.cn$/i.test(url.hostname)) return undefined
  return url.href
}
