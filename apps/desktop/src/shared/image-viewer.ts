/**
 * Main → viewer window push. The viewer never invokes Main and never sees a capability, id, path or
 * source URL; it only builds viewer-partition locators that Main resolves against the live session.
 */
export const IMAGE_VIEWER_CHANNEL = 'weflow-lite:image-viewer:view'

/**
 * `open` shows (or focuses) the viewer for a new session. Later calls for the same session only
 * update a viewer that is still showing it: an HD swap or a notice never reopens a closed window.
 * `locatable` marks a chat picture the opener can find again (定位到聊天位置).
 */
export type WeFlowLiteImageViewerView = { session: string; label: string; notice?: string; open: boolean; theme?: WeFlowLiteImageViewerTheme; locatable?: boolean; steps?: WeFlowLiteImageViewerSteps; fetch?: WeFlowLiteImageViewerFetch }

/**
 * 从微信下载 (media.cdn.download) for a chat picture whose original or 实况 clip is not on this
 * computer: what the opener can fetch for this session, and whether it is fetching now. The
 * opener runs the download; the viewer only asks for it through the `fetch` action.
 */
export type WeFlowLiteImageViewerFetchKind = 'original_image' | 'live_clip'
export type WeFlowLiteImageViewerFetch = { kinds: WeFlowLiteImageViewerFetchKind[]; running: boolean }
export const IMAGE_VIEWER_FETCH_KINDS: readonly WeFlowLiteImageViewerFetchKind[] = ['original_image', 'live_clip']

/**
 * A chat picture opened from a 图片与视频 grid: whether its opener has a picture before or after
 * it. 上一张 / 下一张 reach only the opener, which opens the neighbour as a new session.
 */
export type WeFlowLiteImageViewerSteps = { previous: boolean; next: boolean }

/** The main window's resolved appearance; the viewer's own session cannot read it. */
export type WeFlowLiteImageViewerTheme = 'light' | 'dark'

export type WeFlowLiteImageViewerPayload = {
  session: string
  label: string
  notice?: string
  theme?: WeFlowLiteImageViewerTheme
  locatable?: boolean
  steps?: WeFlowLiteImageViewerSteps
  image?: { mimeType: string; dataBase64: string }
  /** A moment post's media: metadata only, the bytes come through `viewerMediaLocator`. */
  gallery?: WeFlowLiteImageViewerGallery
  /**
   * A chat 实况照片: `ready` once its motion clip plays through the session's `live` locator,
   * `missing` when the local original holds none. Absent for ordinary pictures.
   */
  live?: WeFlowLiteImageViewerLive
  /** 从微信下载 offered for this chat picture; absent when nothing is missing or it cannot be fetched. */
  fetch?: WeFlowLiteImageViewerFetch
}

export type WeFlowLiteImageViewerLive = 'ready' | 'missing'

/** `hasLive`: a 实况照片 whose motion clip plays through the item's `live` locator. */
export type WeFlowLiteImageViewerGalleryItem = { kind: 'image' | 'video'; width: number; height: number; hasThumb: boolean; hasFull: boolean; hasLive?: boolean }
export type WeFlowLiteImageViewerGallery = { items: WeFlowLiteImageViewerGalleryItem[]; index: number }

/** Main window → Main: the post's own display capabilities, which Main keeps and never forwards. */
export type WeFlowLiteMomentViewerItem = { kind: 'image' | 'video'; url: string; thumb: string; width: number; height: number; live?: string }
export type WeFlowLiteMomentViewerRequest = { items: WeFlowLiteMomentViewerItem[]; index: number }

export const MOMENT_VIEWER_MAX_ITEMS = 100
/** `live` is a 实况照片's motion clip. */
export type ViewerMediaRendition = 'thumb' | 'full' | 'live'

/** Meaningful only inside the viewer's own partition, and only while Main still shows that session. */
export function viewerMediaLocator(session: string, index: number, rendition: ViewerMediaRendition): string {
  return `alpha-media://viewer/${session}/${index}/${rendition}`
}

/** The viewer's title bar is taller than other windows' (WeChat's tool row); the traffic lights centre in it. */
export const IMAGE_VIEWER_BAR_HEIGHT = 48

/**
 * Viewer → Main, the viewer's only request besides its window buttons: do something with the
 * picture on screen. Main resolves the picture itself from the session it shows and the item
 * index; the viewer never names a file, cache entry or capability.
 */
export const IMAGE_VIEWER_ACTION_CHANNEL = 'weflow-lite:image-viewer:action'
/** 保存 (a save dialog), 复制 (the picture at `point` in the viewer), 使用系统默认方式打开, 定位到聊天位置, 从微信下载 (`fetch`). */
export type WeFlowLiteImageViewerAction = 'save' | 'copy' | 'open' | 'locate' | 'previous' | 'next' | 'fetch'
export type WeFlowLiteImageViewerActionRequest = { session: string; action: WeFlowLiteImageViewerAction; index?: number; point?: { x: number; y: number }; fetch?: WeFlowLiteImageViewerFetchKind }
export type WeFlowLiteImageViewerActionResult =
  | { status: 'done'; fileName?: string }
  | { status: 'cancelled' }
  | { status: 'failed'; code: string }
