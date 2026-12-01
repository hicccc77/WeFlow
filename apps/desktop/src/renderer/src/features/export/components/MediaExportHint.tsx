/** Export limits affect completeness, so explain them before the user starts. */
export function MediaExportHint({ enabled }: { enabled: boolean }) {
  return <><p className="export-hint">{enabled
    ? '附件保存在文档旁的配套文件夹。每次最多 512 项；图片和文件单项 15 MiB，语音和视频单项 8 MiB，全部附件合计 32 MiB；缺失、不支持或超过限制的附件会列为未保存。分享时请同时带上文档和配套文件夹，可缩小时间范围分批导出。'
    : '当前只保存消息内容和信息，不保存图片、语音、视频或文件附件本身。'}</p>
    {enabled && <p className="export-hint">合并转发中的附件暂不展开，会标为未保存；语音可能保留原始 SILK 格式，需要兼容的播放器。</p>}
  </>
}
