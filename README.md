<div align="center">

# 🐳 dsh-her

**鲸鱼娘的身体引擎** · 住在壁纸里、浮在桌面上、住在网页和手机里<br>
会说话、会听、会先开口、记得你

*A body engine for AI desktop companions — a [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) plugin.*

[![npm](https://img.shields.io/npm/v/dsh-her?color=2b6cb0&label=npm&logo=npm)](https://www.npmjs.com/package/dsh-her)
[![下载量](https://img.shields.io/npm/dm/dsh-her?color=2b6cb0&label=%E4%B8%8B%E8%BD%BD%E9%87%8F)](https://www.npmjs.com/package/dsh-her)
[![dsh-pick](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/AIcivilization/dsh-pick/catalog/badge/dsh-her.json)](https://github.com/AIcivilization/dsh-pick)
[![平台](https://img.shields.io/badge/%E5%B9%B3%E5%8F%B0-macOS%20%7C%20Windows%20%7C%20%E7%BD%91%E9%A1%B5-0f766e)](#安装)
[![License: MIT](https://img.shields.io/github/license/AIcivilization/dsh-her?color=64748b)](https://github.com/AIcivilization/dsh-her/blob/main/LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/AIcivilization/dsh-her?style=social)](https://github.com/AIcivilization/dsh-her/stargazers)

[使用说明](https://github.com/AIcivilization/dsh-her/blob/main/docs/使用说明.md) · [项目网页](https://aicivilization.github.io/dsh-her/) · [反馈问题](https://github.com/AIcivilization/dsh-her/issues) · 觉得好玩，点个 ⭐ Star

</div>

## 默认设计包 · 听澜、汐音与小鲸

[![听澜与汐音的桌宠、对话头像和动态壁纸演示](https://aicivilization.github.io/dsh-her/designs/dsh-her-tinglan-xiyin.jpg)](https://aicivilization.github.io/dsh-her/#designs)

**[观看 21.5 秒演示](https://aicivilization.github.io/dsh-her/#designs)** · [下载 MP4](https://aicivilization.github.io/dsh-her/designs/dsh-her-tinglan-xiyin.mp4)

第一次打开「她」，选一个喜欢的角色就能开始。可以勾选多套，再指定先使用谁。也可以导入自己的 ZIP，或选「先跳过，以后自己做」。跳过后，在「制作形象」里从头做，或在「设计包 → 默认设计包」里随时回来选。

| 设计包 | 风格 | 下载 |
| --- | --- | --- |
| 听澜 | 真人风格，临窗听海、月下船灯 | [ZIP · 37.2 MB](https://github.com/AIcivilization/dsh-her/releases/download/v0.11.0/tinglan-whale-1.0.1.zip) |
| 汐音 | 二次元风格，灯塔听潮、晚霞纸船 | [ZIP · 23.3 MB](https://github.com/AIcivilization/dsh-her/releases/download/v0.11.0/xiyin-tide-1.0.0.zip) |
| 小鲸 · **社区版** | 经典鲸鱼娘，海边值班、趁热开饭 | [ZIP · 11.5 MB](https://github.com/AIcivilization/dsh-her/releases/download/design-whale-maid-community-v1.0.0/whale-maid-community-1.0.0.zip) |

三套都有透明桌宠、对话头像、三幅壁纸、开机动画、皮肤、三视图和人设。听澜与汐音使用动态壁纸，小鲸使用静态插画。首启只下载勾选的包，之后可在「她 → 设计包 → 默认设计包」补装。下载好的 ZIP 可以直接导入，无需解压。

**小鲸 · 经典鲸鱼娘社区版** 是非官方同人作品。原型「溟月」由 [上善无形](https://www.bilibili.com/opus/1231977657712771073) 创作，女仆版由 [ZipZipPipe](https://space.bilibili.com/4168597) 设计。动画和动作提示词来自 PC2005-cloud 的 [https://github.com/PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet)。[AIcivilization](https://github.com/AIcivilization/dsh-her) 适配了场景编排，保留 12 段原动画，新增 AI 辅助绘制的壁纸和三视图、皮肤及像素背景。按 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hans) 署名、非商业性使用、相同方式共享。公开分享时请保留原项目链接、署名和修改说明。[完整来源及许可正文](https://aicivilization.github.io/dsh-her/designs/whale-maid-community-credits.txt) 同时收录于 ZIP 的 `README.md`。

**听澜、汐音与演示视频** 由 AIcivilization 创作。仅限个人使用，请保留署名，未经许可不得再分发。插件源代码采用 MIT 许可。

## 她能做什么

- 🏠 **住在哪儿都行**：壁纸里、桌面上、dsh 网页里；手机打开 dsh 网页也能找到她。
- 🎙️ **语音聊天**：按一下快捷键说话，说完自动发出；她说话时你开口就能打断她。
- 💬 **会先开口**：你回到电脑前、有事快到了，她会主动说一句。不吵，夜里不打扰。
- 🫧 **碰她有反应**：点她马上有动作，按住是摸摸头。
- 📒 **记得你**：你说过的事她记得，只存在你自己的电脑上。
- 🎭 **好几个角色**：各有人设、声音和形象，粘贴一张人设卡就能开始。
- 🎨 **样子随你换**：六套初始模版和素材指南；皮肤、开机动画、别人做的设计包都能装。
- 👾 **像素表情**：把照片、视频（绿幕也能抠干净）变成会动的像素画，导出 GIF 发微信当表情；也能掷骰子、跟 AI 说一句话来做，当开机动画或 dsh 对话背景。

## 安装

在 dsh 的插件页搜 `dsh-her` 安装。首次启动会打开选择页，也可以点 dsh 左侧的「她」进入。看桌宠无需先配置模型，聊天功能需要可用的模型。

支持 dsh 0.2.x、0.3.x（从 0.3.0-rc.1 起）和 0.4.x。使用 [dsh 0.4.0-rc.1](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.4.0-rc.1) 或其他 0.4.x 版本时，请将 `dsh-her` 更新到 **0.11.3** 或更高版本，然后重启 dsh。

dsh 桌面版自带运行时。使用命令行版时，dsh 0.2.3-alpha.2 起需要 Node.js 24.22.3（24.x 系列内可用更高版本）或 26.13.1 及以上。

- **dsh 版**：她住在 dsh 网页里。
- **dsh + 桌面版**（Mac、Windows 上默认）：再加一个桌面程序，她能浮在桌面上、住进壁纸里。dsh 启动后自己下载安装，Mac 约 150 MB，Windows 约 210 MB。只想要 dsh 版，在「她」页面点"只要 dsh 版"。

说话：**⌃⌥空格**（Windows：Ctrl+Alt+空格）；打开对话小条：**⌃⌥↩**（Windows：Ctrl+Alt+Enter）。

## 隐私

记忆和设置都存在你自己的电脑上，API key 存在系统钥匙串里。默认设计包的封面从项目官网加载，选中并确认后才下载对应的 ZIP。下载时会校验文件大小和 SHA-256。

## 一起来玩

做了好玩的皮肤、形象、像素动画或像素表情，分享出来：[怎么做、怎么分享](https://github.com/AIcivilization/dsh-her/blob/main/CONTRIBUTING.md) · [作品投稿](https://github.com/AIcivilization/dsh-her/issues/new?template=design-pack.yml) · [作品墙](https://aicivilization.github.io/dsh-her/#works)。

## 致谢

- [@wazgii](https://github.com/wazgii)：找到了她说话时的两个问题：主动说的短句没有声音、两句话叠在一起播，把原因一步步查清楚，还给出了修法（[#1](https://github.com/AIcivilization/dsh-her/issues/1)）。

---

[使用说明](https://github.com/AIcivilization/dsh-her/blob/main/docs/使用说明.md) · [一起来玩](https://github.com/AIcivilization/dsh-her/blob/main/CONTRIBUTING.md) · MIT 许可
