export const FIRST_LAUNCH_NOTICE_VERSION = 1
export const FIRST_LAUNCH_NOTICE_MIN_READ_MS = 10_000

export type FirstLaunchNoticeSection = {
  heading: string
  paragraphs: readonly string[]
}

export type FirstLaunchNoticeStatus = {
  accepted: boolean
  remainingMs: number
  minReadMs: number
}

/**
 * 首次启动强制弹窗的文案配置。
 * 可直接修改此对象中的标题、公告正文、用户协议条款和按钮文字；
 * 文案变更后会自动使旧的已读签名失效，要求重新阅读 10 秒并确认。
 */
export const FIRST_LAUNCH_NOTICE_COPY = {
  eyebrow: '首次启动须知',
  title: '用户使用协议与免费公告',
  sections: [
    {
      heading: '免费公告',
      paragraphs: [
        'WeFlow-Lite 为免费软件，仅供个人学习、研究与合法合规的本地微信数据整理、分析与导出使用。',
        '请勿将本软件用于任何商业倒卖、收费代提取或违反法律法规的用途；如您从任何第三方渠道付费购买本软件，请谨防受骗。'
      ]
    },
    {
      heading: '用户使用协议',
      paragraphs: [
        '1. 本地处理与隐私边界：本软件仅在您的本地设备中读取并处理您明确授权的微信数据目录，不会擅自向外部服务器上传您的聊天记录、联系人或媒体文件。',
        '2. 合法授权使用：请确保您仅对本人合法持有或已取得明确授权的数据使用本软件，因违规使用他人数据产生的一切法律责任由使用者自行承担。',
        '3. 免责声明：本软件按“现状”提供，开发者不对因系统环境差异、原始数据损坏、微信版本变更或第三方安全软件拦截导致的数据读取异常或导出中断承担责任；重要数据请提前做好备份。',
        '4. 协议生效：请认真阅读本协议不少于 10 秒，点击“我已阅读并同意”即视为您已充分理解并接受上述全部内容；若不同意，请点击“不同意并退出”停止使用本软件。'
      ]
    }
  ] satisfies readonly FirstLaunchNoticeSection[],
  confirmLabel: '我已阅读并同意',
  declineLabel: '不同意并退出'
} as const
