<h1 align="center">WeFlow</h1>

<p align="center">
  <img src="next.png" alt="app" width="90%">
</p>

<p align="center">
  面向 Windows x64 的全本地微信聊天记录导出与年度报告的桌面应用
</p>

<p align="center">
  <a href="https://github.com/hicccc77/WeFlow/stargazers"><img src="https://img.shields.io/github/stars/hicccc77/WeFlow?style=flat&label=Stars&labelColor=2A3B4C&color=60A5FA" alt="Stargazers"></a>
  <a href="https://github.com/hicccc77/WeFlow/network/members"><img src="https://img.shields.io/github/forks/hicccc77/WeFlow?style=flat&label=Forks&labelColor=2A3B4C&color=60A5FA" alt="Forks"></a>
  <a href="https://github.com/hicccc77/WeFlow/releases"><img src="https://img.shields.io/github/downloads/hicccc77/WeFlow/total?style=flat&label=Downloads&labelColor=2A3B4C&color=60A5FA" alt="Downloads"></a>
  <br><br>
  <a href="https://t.me/weflow_cc"><img src="https://img.shields.io/badge/Telegram-频道-60A5FA?style=flat&logo=telegram&logoColor=white&labelColor=2A3B4C&color=60A5FA" alt="Telegram Channel" style="height: 24px; vertical-align: middle;"></a>
  <a href="https://star-history.com/#hicccc77/WeFlow"><img src="https://api.star-history.com/badge?repo=hicccc77/WeFlow&theme=dark" alt="Star History Rank" style="height: 30px; vertical-align: middle;"></a>
</p>

## 简介

WeFlow（WeFlow-Lite）是一款全本地微信聊天记录浏览、导出与年度/双人统计分析桌面工具。所有数据解析、检索、统计与导出均在本地完成，不上传你的聊天数据与隐私信息。

## 主要功能

- **多格式聊天与媒体导出**：支持聊天记录导出，以及图片、语音、视频、表情和文件等媒体内容的本地整理与导出。
- **年度报告与双人报告**：生成个人年度聊天统计报告与双人互动统计报告。
- **全本地隐私保护**：数据解析与存储均留在本机，无需把聊天内容传给外部服务。

## 下载与使用

1. 前往 [GitHub Releases](https://github.com/hicccc77/WeFlow/releases) 下载最新的 `WeFlow-Lite-*-x64.zip`。
2. 解压到本地目录后运行 `WeFlow-Lite.exe`。
3. 首次使用时，保持电脑版微信处于登录状态，按界面引导连接账号并完成图片密钥获取。
4. **系统要求**：Windows 10 / Windows 11（64 位 / x64）。

## 本地开发

环境要求：Node.js 24、仓库固定的 `pnpm` 版本，以及安装了 `grpcio-tools` 的 Python。

```powershell
corepack pnpm install --frozen-lockfile
python -m pip install grpcio-tools==1.80.0
npm run contracts:ts
npm test
npm run dev
```

表情图像是可选的本地资源，详情参见 [表情资源说明](apps/desktop/src/renderer/public/wxemoji/NOTICE.md)。

## 开源协议

本项目基于 **CC BY-NC-SA 4.0** 协议发布，详情见 [LICENSE](LICENSE)。

## Star History

<a href="https://www.star-history.com/#hicccc77/WeFlow&type=date&legend=top-left">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=hicccc77/WeFlow&type=date&theme=dark&legend=top-left" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=hicccc77/WeFlow&type=date&legend=top-left" />
    <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=hicccc77/WeFlow&type=date&legend=top-left" />
  </picture>
</a>

<div align="center">

---

**请负责任地使用本工具，遵守相关法律法规**

**本软件永久免费，严禁二次售卖，任何来自非官方渠道的使用者将不受支持，后果自负**

</div>
