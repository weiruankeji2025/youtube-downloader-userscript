<div align="center">

![YouTube 下载脚本](assets/banner.webp)

# ⬇️ YouTube 视频下载油猴脚本

[![一键安装](https://img.shields.io/badge/⬇_一键安装-Tampermonkey-red?style=for-the-badge)](https://raw.githubusercontent.com/weiruankeji2025/youtube-downloader-userscript/main/youtube-downloader.user.js)
[![stars](https://img.shields.io/github/stars/weiruankeji2025/youtube-downloader-userscript?style=for-the-badge&color=ff5252)](https://github.com/weiruankeji2025/youtube-downloader-userscript/stargazers)
[![License](https://img.shields.io/badge/License-MIT-green?style=for-the-badge)](LICENSE)

</div>

在 YouTube 播放页添加「⬇ 下载」按钮，列出页面已提供的直链格式（清晰度、文件大小），点击即可下载。支持普通视频页和 Shorts（右下角悬浮按钮）。

> 仅用于下载你自己拥有或已获授权下载的内容。本脚本只使用页面直接提供的链接，不解密、不绕过任何访问限制；链接被加密的视频会提示无直链格式。

## 安装

1. 安装 [Tampermonkey](https://www.tampermonkey.net/) 浏览器扩展。
2. 点击 **[一键安装脚本](https://raw.githubusercontent.com/weiruankeji2025/youtube-downloader-userscript/main/youtube-downloader.user.js)**，在 Tampermonkey 弹出的页面点「安装」。之后脚本有新版时，Tampermonkey 会自动检查更新。
3. 打开任意 YouTube 视频页，点击标题附近的红色「⬇ 下载」按钮，选择格式。

### iPhone / iPad（Safari + Stay）

1. App Store 安装 Stay for Safari，在「设置 → Safari → 扩展」里打开并允许所有网站。
2. 在 Safari 打开上面的「一键安装脚本」链接，按 Stay 提示确认安装。
3. 在 Safari 里打开 m.youtube.com 的视频页（不要跳进 YouTube App），点右下角红色「⬇ 下载」，选格式后等进度走完，再点「保存视频」，在分享面板里选「存储视频」存到相册，或下载到「文件」App。

## 说明

- 「视频+音频」为完整文件，一般最高 720p。
- 「仅视频 / 仅音频」为分离轨道（高清常用），需自行用 ffmpeg 等工具合并。
- 列表为空时面板会写明原因：格式全被加密，或没读到格式数据（直播、需登录/年龄验证等）。
- 文件名自动使用视频标题 + 清晰度。

## 开发与测试

核心逻辑（文件名清洗、格式解析/排序、诊断计数）是纯函数，可在 Node 里单测：

```bash
node --check youtube-downloader.user.js
node test.js
```

---

<div align="center">

**[威软科技 weiruan.org](https://weiruan.org)** · 开源项目同步更新中

</div>
