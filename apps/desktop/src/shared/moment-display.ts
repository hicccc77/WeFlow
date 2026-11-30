/** Renderer-safe semantic projection. Media URLs are revocable Main capabilities. */
export type WeFlowLiteMomentMedia = {
  kind: 'image' | 'video'
  type: number
  url: string
  thumb: string
  width: number
  height: number
  unavailableReason?: string
  /** 实况照片: the motion clip of this photo; `url` is a Main capability ('' when it is not available). */
  livePhoto?: WeFlowLiteMomentLivePhoto
}

export type WeFlowLiteMomentLivePhoto = { url: string; durationMs: number }

export type WeFlowLiteMomentPerson = { username: string; nickname: string }

/** A custom sticker in a comment; `url` is a Main capability like post media. */
export type WeFlowLiteMomentCommentEmoji = {
  url: string
  width: number
  height: number
  unavailableReason?: string
}

export type WeFlowLiteMomentComment = WeFlowLiteMomentPerson & {
  content: string
  replyUsername: string
  replyNickname: string
  /** Custom stickers (comment_content_type 1); WeChat keeps a `[动画表情]` placeholder or no text. */
  emojis: WeFlowLiteMomentCommentEmoji[]
  /** Pictures (comment_content_type 2); WeChat keeps a `[图片]` placeholder or no text. */
  images: WeFlowLiteMomentMedia[]
}

/** A shared 视频号 post (`feed`, type 28) or 视频号直播 (`live`, type 34). */
export type WeFlowLiteMomentFinder = {
  kind: 'feed' | 'live'
  nickname: string
  desc: string
  /** Main capability for the channel avatar; '' when absent. */
  avatar: string
  mediaCount: number
  /** First cover; viewable like post media. */
  cover?: WeFlowLiteMomentMedia
}

/** A shared song (QQ音乐, 微信听一听, …). */
export type WeFlowLiteMomentMusic = {
  title: string
  singer: string
  album: string
  /** https play page; '' when absent or not https. */
  url: string
  durationMs: number
  /** Album art capability; not viewable media. */
  cover?: WeFlowLiteMomentMedia
}

export type WeFlowLiteMomentDetail = {
  schema: 'alpha.moment.v1'
  parseStatus: 'parsed' | 'plain'
  media: WeFlowLiteMomentMedia[]
  linkTitle: string
  linkUrl: string
  /** Absent for other posts and from components older than the finder projection. */
  finder?: WeFlowLiteMomentFinder
  /** Absent for other posts and from components older than the music projection. */
  music?: WeFlowLiteMomentMusic
  location: string
  likes: WeFlowLiteMomentPerson[]
  comments: WeFlowLiteMomentComment[]
}
