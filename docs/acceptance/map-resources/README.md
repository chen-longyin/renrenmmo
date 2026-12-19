# 七桥河谷资源地图验收

使用 Chromium 和游戏字库检查[桌面](world.jpg)、[手机竖屏](portrait.jpg)与[手机横屏](landscape.jpg)。手机模拟启用 `isMobile` 和 `hasTouch`，双指通过 CDP `Input.dispatchTouchEvent` 注入。使用种子 `20261127`，角色在石溪村，叠加含中桥的巡逻任务。验证到客户端发起导航时传出的资源编号，不涉及联网移动和采集结算。

总览、筛选和分组点选通过 22 种画幅检查，包括桌面 1366×768、手机 390×844 和 844×390，以及 320×320、400×390 和 480×320 等短窄窗口。下方自动化用例覆盖其中的代表性画幅。

- 总览：25 处矿脉、16 棵林木均能通过单点或分组找到。400×390 窗口原来只有 68 像素宽的画布，仅显示 6 处资源。图例移到下方后画布为 198 像素，能显示全部 41 处资源。
- 点选：点击四处林场和铁心洲的数字只放大。放大后逐个点击 16 棵树、4 个火塘和 5 处精铁矿，每次只收到对应对象的编号。循环切换两种筛选，关闭再打开恢复总览。
- 手势：拖出再回到原位、没有中间移动事件而在远处松开、失去指针捕获、按住时定位、从 390×844 转到 844×390 和双指缩放均不发起导航。中断后可再次点选。

## 复查

在仓库根目录运行，`MMO_AUTH_TEST_CHROMIUM` 指向本机 Chromium 可执行文件。未设置时会跳过真实 HUD 的两个浏览器用例。

```bash
MMO_AUTH_TEST_CHROMIUM=/path/to/chrome pnpm exec vitest run \
  packages/client/test/mineMarkers.test.ts \
  packages/client/test/worldMapLabels.test.ts \
  packages/client/test/worldMapPanel.test.ts
```
