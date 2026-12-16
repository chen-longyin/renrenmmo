# 装备套装验收记录

[v1.4.0 军衔套装验收](acceptance/military-sets/README.md)记录套装改版时的结果。当前授衔规则见[军衔与军功](MILITARY_RANKS.md)。

> 本文是 PR #6 原分支的验收记录，数值、截图和 Windows 单测失败均不代表合入 PR #4、#5 后的 v0.20.0。集成结果见[集成验收记录](EQUIPMENT_SETS_INTEGRATION.md)。

验收日期：2026-12-09
代码分支：`dev`（从 `c0c9c32` 创建）
版本：`0.19.0`，协议 23，地图布局 9
范围：套装阶位发光、套装状态面板、机器人压测、单机容量回归。

## 1. 无头浏览器画面验收

使用 Playwright 1.65.3 驱动本机 Microsoft Edge，启动参数 `--use-angle=swiftshader --enable-unsafe-swiftshader`。测试角色为 30 级 `glowtest`，分别穿 `oathkeeper` 五件套和 `dragonspawn` 五件套。

| 场景 | 视口 / 画质 | 实际结果 | 截图 |
| --- | --- | --- | --- |
| 龙裔五件套 | 桌面 1440×900，高画质 | 角色出现红色自发光、18 个环绕粒子和双重地面环 | [dragonspawn-desktop.png](acceptance/equipment-sets/dragonspawn-desktop.png) |
| 龙裔局部 | 桌面，高画质 | 放大后能看到粒子绕身和两层地面环 | [dragonspawn-closeup.png](acceptance/equipment-sets/dragonspawn-closeup.png) |
| 守誓者五件套 | 桌面 1440×900，高画质 | 金色发光；等待服务端生成护盾后，左上状态栏显示“守誓者护盾 / 护盾 9” | [oathkeeper-desktop.png](acceptance/equipment-sets/oathkeeper-desktop.png) |
| 守誓者竖屏 | 390×844，DPR 2，触摸 | 状态栏约 `x=10,y=651,w=129,h=25`，动作栏约 `y=732`，没有重叠 | [oathkeeper-mobile-portrait.png](acceptance/equipment-sets/oathkeeper-mobile-portrait.png) |
| 守誓者横屏 | 844×390，DPR 2，触摸 | 修正后状态栏约 `x=10,y=197,w=129,h=25`，动作栏 `x=510,y=282`，聊天 `x=11,y=276`，不再横跨整屏 | [oathkeeper-mobile-landscape.png](acceptance/equipment-sets/oathkeeper-mobile-landscape.png) |

结论：

- 阶位发光、粒子、地面环和护盾状态面板均由实际运行的游戏画面确认，不是只看单测。
- 低画质或默认 `auto` 画质下只保留防具边缘自发光，不显示粒子和地面环，这是当前画质降级逻辑的预期行为。
- 手机横屏原先 `right:10px` 会让状态栏铺满约 824px；本次在 `@media (pointer: coarse)` 中改为 `right:auto; max-width:min(360px, calc(100vw - 20px))`，复测通过。
- 高画质下套装颜色会把角色整体染得较饱和。链路正确，但发光强度是否下调属于观感取舍，本次没有继续改。

## 2. 机器人压测

命令：

```bash
pnpm bots --count 30 --duration 60 --url ws://[::1]:8080/ws --prefix setbot
```

在停止 Vite 和无头浏览器、重启全新服务器后运行：

| 指标 | 结果 |
| --- | --- |
| 在线机器人 / 时长 | 30 / 60 秒 |
| 快照未知实体 / 坏帧 | 0 / 0 |
| 命中 / 拾取 | 1087 / 116 |
| 服务端跳帧 `skippedTicks` | 0 |
| Tick p95 / p99 | 2 ms / 2 ms |
| 未保存角色 / 慢断开 / 发送积压 | 0 / 0 / 0 |

按 `AGENTS.md` 的验收条件，这次机器人压测通过。`setbot` 的 30 个测试账号已从开发库清理。

## 3. 单机容量回归

本机回环环境：Windows、测试 PostgreSQL 16 容器 `127.0.0.1:55434` 的 `dev` schema、Redis 7 容器 `127.0.0.1:56379` 的 1 号库。除标注外均为 `PATH_WORKERS=2`、`SYNC_WORKER=1`，运行 60 秒并带 `--local-cleanup`。

| 场景 | 人数 | `ok` | Tick p95 / p99 | 移动排队 p95 | 跳帧 / 未知实体 / 坏帧 / 慢断开 | 峰值带宽 / RSS |
| --- | ---: | --- | --- | ---: | --- | --- |
| 混合玩法 | 50 | true | 2 / 2 ms | 92 ms | 0 / 0 / 0 / 0 | 1.81 Mbps / 192 MiB |
| 混合玩法 | 1000 | true | 6 / 8 ms | 143 ms | 0 / 0 / 0 / 0 | 111.08 Mbps / 355 MiB |
| 村口聚集 | 1000 | true | 8 / 10 ms | 42 ms | 0 / 0 / 0 / 0 | 161.65 Mbps / 441 MiB |
| 热点团战，2 条寻路线程 | 1000 | false | 9–13 / 11–18 ms | 174–213 ms | 多数为 0；最早一次跳帧 9 | 176–194 Mbps / 约 400 MiB |
| 热点团战，4 条寻路线程 | 1000 | false | 10 / 13 ms | 157 ms | 0 / 0 / 0 / 0 | 193.84 Mbps / 435 MiB |
| 热点团战，8 条寻路线程 | 1000 | true | 9 / 12 ms | 128 ms | 0 / 0 / 0 / 0 | 186.05 Mbps / 408 MiB |

团战没有稳定过线：

- 默认两条寻路线程下，多次运行的移动排队 p95 为 174、180、182、213 ms，均高于 150 ms 验收线；Tick 本身正常。
- 把 `PATH_WORKERS` 提到 4 后为 157 ms，仍差 7 ms；提到 8 后有一次 128 ms 通过。
- 用未包含套装改动的 `c0c9c32` 做对照：默认 2 条寻路线程为 154 ms、跳帧 0，仍未过 150 ms；8 条寻路线程为 132 ms，但到场率只有 52.7%，仍未满足整项验收。
- 因此团战瓶颈在当前机器和既有主干上已经存在，不能归因于套装逻辑；8 条寻路线程的单次通过也不足以当作稳定容量结论。建议把 1000 人热点团战单独作为容量优化项，不混入套装功能提交。

## 4. 类型检查、构建与单测

| 命令 | 结果 |
| --- | --- |
| `pnpm typecheck` | 三个包全部通过 |
| `pnpm build` | 通过，客户端产物正常生成 |
| `pnpm test` | 1368 passed、12 failed、18 skipped |

12 个失败与套装无关，均为当前 Windows 环境既有问题：符号链接 `EPERM`、Unix 套接字 `EACCES`、`bash` 路径被反斜杠吞掉、资源哈希与生成清单不一致。套装专项测试共 21 项全部通过：共享规则 8、服务器 10、客户端发光 3。

## 5. 已知限制

- 画面验收覆盖了龙裔和守誓者两套，六套的其余颜色没有逐一截图。
- 无头浏览器使用 SwiftShader 软件渲染，截图只证明特效链路和布局，不代表真实显卡帧率。
- 套装发光在角色全身材质上自发光，不是严格意义上的“只描边”；观感强度和染色范围仍可再调。
- 1000 人热点团战在默认配置下未通过移动排队 p95 验收，详见第 3 节。
