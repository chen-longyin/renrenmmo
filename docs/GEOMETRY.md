# Deployment-provided spatial index

An optional `geometry-v1` entry binds a validated rectangular space to a trusted server provider and a trusted client build dependency. Omit both for the default game. The host owns input, prediction, movement, hit tests, combat and persistence.

- Supply the same 64-character lowercase SHA-256 index digest in the space and both providers. The provider must verify its files against that index. Never derive module paths from network data. `MMO_GEOMETRY_MODULE` is an absolute local path to executable code with full process privileges. Pin and audit it as a server dependency.
- The module exports synchronous `open(): Geometry` and optionally `assets()`, which returns a handler taking a GET path and a response. Return false for paths outside the asset catalog. Never join request paths directly to a directory. Handle stream errors and disconnects.
- `stand`, `visible` and `route` operate in metres. A route includes both endpoints. The optional third argument to `route` is a positive expansion limit for bounded requests, including directional steering and monster AI, even behind a sanctuary wrapper. Stop searching and return null when the budget runs out. An omitted argument selects regular navigation. Keep short searches local. A synchronous fallback to a regional search can stall both input and server ticks. The host rechecks segments. On dense regional maps only, keyboard prediction starts when the first move is submitted. Time spent planning it is excluded. Subsequent steps retain the current movement clock. Optional village positions enable the normal sanctuary logic without generating default vendors. On the client a dense region owns its nature models. The host skips the default terrain vegetation bundle but retains shared textures for footsteps. Each path worker binds its own immutable index. Missing, changed or invalid indices must fail before login.
- Build the client with the matching `MMO_CLIENT_MODULE`. Its `prepare` returns the index, atlas, ground sampler and scene factory described in regionView.ts. Immutable assets may be shared across logins. Dispose scene nodes, audio, subscriptions and workers on logout. The host owns the only frame loop. The game build never publishes the game instance. Use independent test tools for observation. See [build isolation](BUILD_ISOLATION.md).
- Test both the clean and configured builds. Removing the module requires removing the entry and returning to the original world database. Never rebind an existing store to a different map.

## 退登与弱网停步

地图面板和 HUD 可跨会话复用。停服或登出时，游戏清掉鼠标攻击回调，两张地图释放对空间数据、图集、矿点时钟及导航目标的引用。自定义地表也应在 dispose 时解绑控件、移除 DOM、停止音频并释放场景，即使外部仍然持有某个旧控件。本局异步清理不得操作下一局的资源。

启用 geometry 的地图仍由服务端按收包时间裁定位置。以下规则只调整客户端键盘预测，未增加报文字段。

- 一次连续行走开始时，如果测得 RTT 超过一个逻辑步，在首次超过半个逻辑步的输入或渲染间隔内留出四分之一步的余量。换向、续段不重复计入。未触发慢帧时不扣时间。
- 非技能状态下，松键时若距上次预测超过两个逻辑步，不在松键回调里再补跑这一整段。保留停步序号、确认超时、碰撞及权威位置校正。卡住时若指令已及时到达，确认后可能需要向前补齐。
- 默认地图不启用这两项预测调整。没有增加服务端位移额度，也没有修改跳跃和闪避动作时长。

## 扩展地形的慢帧预测

键盘换向、持键更新共用单调时钟。连续两步以上没有观察到新帧时，仅先模拟一个逻辑步，最多暂存四步时间。同向续行每帧最多多走 20% 时间，换向、松键、位移技能或重置时放弃暂存。长帧后直接松键仍等待服务器确认。校正按实际路径逐个拐点前进，停步时每帧最多收敛一个基础逻辑步。服务器收包、速度、碰撞和停步序号不变。无外部地形时保持默认行为。
