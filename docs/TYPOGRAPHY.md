# 人人大陆界面字体

浏览器从游戏站点加载两套简体中文可变字体。思源宋体 SC 用于标题、地名和叙事，思源黑体 SC 用于操作和实时信息。两者都按实际用字裁剪。运行游戏、普通构建和部署只需游戏仓库中的成品。

## 排版

样式入口在 [style.css](../packages/client/src/style.css)。数字使用等宽数字特性，保持血量、计数和倒计时更新时的宽度稳定。表中的字号是 HUD 100% 时的常用值，单位为 CSS 像素。

| 内容 | CSS 变量 | 字重 | 电脑 / 手机 |
| --- | --- | --- | --- |
| 游戏名 | `--font-title` | 900 | 48–64 / 38–40 |
| 章节、世界地图地名和罗盘 | `--font-display` | 700 | 章节 23 / 18，地图按比例避让 |
| 菜单、面板标题、军衔与套装 | `--font-display` | 700 | 面板 18–22 / 16–18，头像军衔 12 / 11 |
| 日志外的任务名、物品名、NPC 名称 | `--font-display` | 600 | 14–16 / 12–14，紧凑武器栏 12 |
| 剧情对话、回顾、书籍和背景故事 | `--font-reading` | 400、500 | 剧情 16 / 14，行高 1.75–1.9 |
| 冒险日志全部文字（含标题、任务、线索和悬赏） | `--font-ui` | 正文 400，操作 500，任务名 600，栏标题 700 | 12 / 11 |
| 背包属性、设置、聊天、选项卡和按钮 | `--font-ui` | 400、500 | 正文 13–14 / 12–13，辅助说明 12 / 11 |
| 人物与怪物名、快捷栏、小地图 | `--font-hud` | 500、700 | 常用 12–14 / 11–13，四字快捷格 11 |
| 生命、法力、经验、冷却、金额和飘字 | `--font-number` | 500、700 | 普通伤害 16 / 15，暴击 24 / 21 |

- 面板内分别标记名称、描述和数值。冒险日志内各项与「北二桥物资争夺」共用面板的字体和字号，标题、进度和奖励用字重和颜色区分。按钮和选项卡保持黑体。
- 手机收起的聊天栏保留 130px 宽度，字号至少 9px，行高至少 13px。聊天触摸区域至少 36px，队伍和招募各至少 44px，输入时字号至少 16px。队伍入口最窄 112px。HUD 缩放沿用设置里的 85%、100%、115%。
- 快捷格最多展示四个汉字。强效治疗药水、强效法力药水、浓缩治疗药和田园胡萝卜分别显示「强效治疗」「强效法力」「浓缩治疗」「胡萝卜」。悬停、无障碍名称和编辑器仍使用完整物品名。
- 底栏按安全区和 HUD 缩放后的可用宽度排版。手机每行五格，放不下右侧两列按钮时，背包、菜单、音效和快捷栏移到技能格下方。电脑要给居中的动作栏和两侧各一份聊天宽度留足空间，否则将聊天栏放到动作栏上方。手枪弹匣条也要预留高度。
- [地图字体](../packages/client/src/mapFonts.ts) 从根样式读取字体列表。世界地图先测量再避让，小地图沿用黑体。字体加载结束后重新绘制，角色站定时也更新。聊天区记录正在阅读的消息，任务栏和物品提示重新计算位置。

## 加载与授权

源码字体在图鉴项目中按 [上游版本与许可](../THIRD_PARTY_NOTICES.md#中文字体与符号) 固定。游戏使用派生名 Renren Serif、Renren Sans 和 Renren Symbols。样式和 [清单](../packages/client/src/assets/fonts/manifest.json) 在 `packages/client/src/assets/fonts/`，授权文件在 `packages/client/public/licenses/fonts/`。

按 `unicode-range` 拆成互不重复的三组。登录页只预载两套首屏字库。进入世界后按需加载常规用字，其中包括章节标题与调查点。剧情专有文字在实际显示时加载。玩家输入也可能命中任一分包。两套 Noto 子集只补齐「⚔♜✦➶▴▾」，当前由 Vite 内联进 CSS。其余字体 URL 由 Vite 加入文件摘要。浏览器使用 `font-display: swap`，下载慢、失败或玩家姓名和消息超出字库时由设备上的字体接替。

## 修改文案和重建

1. 游戏根目录运行 `pnpm fonts:check`。它扫描客户端、共享包和服务器源码，以及 HTML、样式与配置，检查固定用字、分包、文件摘要、许可和体积。[版本说明](RELEASE_NOTES.md)首个版本中以 `> - ` 开头的登录页摘要也计入首屏字库，更新摘要时需要重新检查。该检查也随 `pnpm test` 执行，无需 Python 或素材库。
2. 若缺字，准备好图鉴仓库及一个 Python 环境。默认图鉴在 `/root/workspace/renrenmmo-3dview`，可用 `MATERIAL_VIEWER` 指定，`MATERIAL_ROOT` 仍指向只读基础库。在图鉴根目录建立独立环境。游戏工具优先使用该目录下的 Python，未创建时使用当前环境的 python3。

   ~~~bash
   python3 -m venv .material-work/fonts/venv
   .material-work/fonts/venv/bin/python3 -m pip install -r scripts/fonts/requirements.txt
   ~~~

3. 在游戏根目录执行 `pnpm fonts:build`。首次运行，图鉴工具会按 `scripts/fonts/sources.json` 下载并校验原始字体和许可，缓存到 `.material-work/fonts/sources/`。已有正确缓存时可以离线重建。工具回读 WOFF2 验证字符表和可变字重范围，游戏校验通过后成批写入。
4. 运行 `pnpm fonts:verify` 重新生成并与游戏仓库逐字节比对。打开图鉴的 `.material-work/fonts/release/index.html` 检查样张，核对游戏内实际渲染。更新来源时同步维护图鉴规则、游戏字库和授权文档。
5. 运行 `pnpm typecheck`、`pnpm test` 和 `pnpm build`。设置 `MMO_AUTH_TEST_CHROMIUM`、`MMO_CHAT_TEST_CHROMIUM` 为本机 Chromium 的绝对路径可启用浏览器测试，复用 `tools/models` 的 Playwright 依赖。检查冷缓存请求、禁用字体时的表单以及手机横竖屏。参见[本次验收](acceptance/typography/README.md)。

两份首屏 WOFF2 合计预算 300 KiB，全部 WOFF2 合计预算 2.5 MiB。若上游文件摘要变化，先核对固定的版本、来源及本地缓存，避免使用来源不明的字库。
