# 掉落归属与分配实施规格

本文记录随机分配与全员拾取的实现。第 11 节记录落库和客户端的实际处理方式。

v0.26.0 起按[战斗贡献](THREAT_SYSTEM_PLAN.md)判定资格、归属队伍与无队伍时的抽签权重。实时仇恨只决定怪物选敌。

## 1. 规则总表

| 掉落来源 | 谁能捡 | 窗口 | 状态 |
|---|---|---|---|
| 普通怪 | 任何人 | 落地 0.6 秒后可捡，60 秒消失 | 已实现 |
| 精锐 | 队伍模式决定 | 归属人 10 秒 → 达标者 30 秒 → 公开 | P1 |
| 试炼场 | 队伍模式决定 | 同上 | P1 |
| 巨龙装备 | 队伍模式决定 | 同上 | P1 |
| 巨龙金币、徽记、余烬、材料 | 达标者本人 | 仍按现有凭据进背包 | 不变 |

普通怪掉落不写任何名单；同一 tick 多人够得着时由 [planPickUps](file:///D:/renrenmmo/packages/server/src/world.ts#L3147-L3170) 按距离决定先后，距离相同按角色编号。

## 2. 队伍两种模式

适用对象：精锐、试炼场怪物的全部掉落堆，以及巨龙装备。这些掉落一律落地，不进任何人的背包；区别只在落地之后谁能捡。

### 2.1 随机分配（默认）

1. 每次击杀或结算只抽一次归属人，该次掉出的所有堆共用：
   - 先在“能装备本次掉落里的装备”的达标者里等概率抽；没有能装备的人就在全体达标者里抽。
   - 本次没有装备掉落时，所有达标者都算能装备。
2. 落地时每堆都带 `reservedFor = { characterId: 归属人, until: 落地时刻 + 10 秒 }`、`partyEligibleIds = 达标者`、`partyPublicAt = 落地时刻 + 30 秒`。
3. 10 秒内只有归属人能捡；到点 `reservedFor` 失效，自动按全员拾取规则处理。

### 2.2 全员拾取

落地时不写 `reservedFor`，只写 `partyEligibleIds = 达标者`、`partyPublicAt = 落地时刻 + 30 秒`；达标者谁先捡到归谁，30 秒后对外公开。

### 2.3 达标者名单与无队伍

| 来源 | 达标者名单 | 备注 |
|---|---|---|
| 精锐 | 有效参战者中伤害第一及其队友，另加贡献分达到全场 5% 的有效参战者 | 最近 60 秒造成过伤害或有承伤记录才算有效参战，按永久角色编号冻结 |
| 试炼场 | 击杀者本人 | 试炼场不与队友共享，名单只有一人 |
| 巨龙 | 累计伤害达到最大生命 1% 且最后 60 秒造成过伤害，或贡献分达到全场 5% 且最后 60 秒有伤害或有效承伤 | 无人达标时按近期命中者的累计伤害抽一名装备候选，无个人奖励、主线或「猎首」进度 |

- 队长用 `partyState.lootMode` 对应的模式分配掉落。取有效成员贡献分总和最高的队伍，同分取队伍编号小者。
- 无队伍时用 `pickBlendOwner` 按 70% 伤害占比加 30% 贡献分占比抽归属人，其余与随机分配相同。
- 结算后换队长或改模式不影响已落地的掉落。

## 3. 常量与纯函数（新建 `shared/src/loot.ts`）

```ts
export type LootMode = 'random' | 'free';
export const LOOT_MODES: readonly LootMode[] = ['random', 'free'];
/** 随机分配的归属人独占窗口。 */
export const LOOT_RESERVE_MS = 10_000;

export interface LootCandidate {
  characterId: number;
  /** 职业能否使用本次掉落的装备（canEquipClass）。 */
  canEquip: boolean;
  /** 本场贡献伤害，只在无队伍时用来加权。 */
  damage: number;
}

/** 等概率抽归属人：优先 canEquip，全员不能装备时退回全体。roll ∈ [0,1)。 */
export function pickRandomOwner(candidates: readonly LootCandidate[], roll: number): number | null;
/** 巨龙无人达标时按伤害抽取一名装备候选。 */
export function pickDamageOwner(candidates: readonly LootCandidate[], roll: number): number | null;
```

- 两个函数都是纯函数，不碰浏览器和服务器接口；`candidates` 为空返回 `null`。
- 随机源沿用 `World` 构造参数里的掉落随机函数，读取顺序固定在归属人抽签那一步。
- `shared/src/loot.ts` 的 `pickBlendOwner(candidates, random)` 使用 `ScoredLootCandidate`。先筛选能装备的人，再在池中分别归一化伤害与贡献分，合并权重后只读一次随机数。

## 4. 数据结构改动

| 文件 | 改动 |
|---|---|
| `shared/src/party.ts` | `PartyState` 增加 `lootMode: LootMode`；非队长改模式复用 `PartyErrorReason` 的 `notLeader` |
| `shared/src/protocol.ts` | 队伍请求联合增加 `{ t: 'lootMode'; mode: LootMode }`，`decodeClientMsg` 只接受两个枚举值，其余丢弃；掉落信息（`DropInfo`）用 `reservedFor` 表示个人独占窗口，用 `partyPublicAt` 表示达标者优先期截止时间，用 `pickupPriority` 表示本人资格 |
| `shared/src/constants.ts` | `GAME_PROTOCOL_VERSION` 26 → 27，`MAP_LAYOUT_VERSION` 不动 |
| `server/src/entity.ts` | `Drop` 增加 `reservedFor?: { characterId: number; until: number }` |
| `server/src/parties.ts` | `Party` 保存 `lootMode`（建队时 `'random'`）；`request` 增加 `lootMode` 分支，`isLeader` 通过后改值并 `publish`；`state()` 带出 `lootMode` |
| `server/src/pvpLoot.ts` | `LootStack` 增加 `party?: { eligibleIds; publicMs; reserved? }`（落库按距结算时刻的毫秒保存）；`SavedLootStack` 增加读库换算出的绝对时间 `partyEligibleIds?`、`partyPublicAt?`、`reservedFor?`。掉落表新增 `party jsonb` 列，见第 11 节 |

## 5. 服务端行为改动

### 5.1 拾取判定（[canPickUp](file:///D:/renrenmmo/packages/server/src/world.ts#L3172-L3180)）

在现有顺序里插入一条，位置在 `persistent.reserved` 之后、`partyEligibleIds` 之前：

```ts
if (drop.reservedFor && now < drop.reservedFor.until && p.characterId !== drop.reservedFor.characterId) return false;
```

其余顺序不变：`pickableAt` → `expireAt` → `persistent.reserved` → 归属人窗口 → 队伍名单 → 半径 → 背包 → 视线。`planPickUps` 复用 `canPickUp`，归属窗口对“最近拾取者”自动生效，不需要新逻辑。

### 5.2 归属人抽签（`world.ts` 私有方法）

```ts
/** 达标者名单 + 模式 → 归属人；全员拾取和无达标者返回 null。 */
private lootOwner(candidates: readonly ScoredLootCandidate[], mode: LootMode | null): number | null
```

- `mode === 'free'` → `null`；`mode === null`（无队伍）→ `pickBlendOwner`；`mode === 'random'` → `pickRandomOwner`。
- 候选人的 `canEquip` 由 `lootCandidates` 预先算好（没有装备掉落时都算能装备），抽签只发生一次，抽完把结果写进该次掉落的所有堆。

### 5.3 精锐与试炼场（[dropLoot](file:///D:/renrenmmo/packages/server/src/world.ts#L3032-L3042)）

- `eligibleIds` 在击杀时固定，试炼场只取击杀者。精锐使用 `BattleContributions.freeze`，伤害第一的队友保留资格，其他人按第 2.3 节判定。套装职业取伤害第一名命中时的记录，离线或重登不改变职业池。
- 在此基础上按 §5.2 抽归属人；`spawnDrop` 增加 `reservedFor` 参数，随 `partyEligibleIds` / `partyPublicAt` 一起写入。
- 普通怪不变：不写名单、不写 `reservedFor`。
- 这些掉落只在内存里，不落库；服务器重启后消失，与普通掉落一致。

### 5.4 巨龙结算与落库（[finish](file:///D:/renrenmmo/packages/server/src/dragonChallenge.ts#L103-L138) 与 `world.ts`）

1. 按第 2.3 节固定资格。达标者中贡献分最高者额外获得 1 份龙心余烬，同分取永久角色编号小者。金币、徽记、余烬和材料仍使用原凭据。
2. 装备不再写进任何人的 `rewards[].equipment`；`finish()` 的返回值改为带 `equipment`、`equipmentAffixes` 和 `ownerCharacterId`。
3. 归属人按 §5.2 抽：`random` 用 `pickRandomOwner`，无队伍用 `pickBlendOwner`，`free` 不抽。
4. `grantDragonReward` 不再发放新场次的装备。击败时把装备、坐标、名单、归属人和相对时限冻结在 `DragonBattle.drop`；`writeDragonBattle` 与场次、个人奖励凭据在同一条 SQL 中写入 `pvp_drops`。确认后 `restoreLoot` 发布，确认前崩溃也可从数据库恢复，无需在线角色挂账：
   - `random`：`persistent.ownerId = 归属人`、`persistent.publicAt = 落地 + 10 秒`（让 [DropGrid](file:///D:/renrenmmo/packages/server/src/drops.ts#L19-L90) 按归属人分桶），同时写 `reservedFor`、`partyEligibleIds`、`partyPublicAt`；
   - `free`：`persistent.ownerId = 候选中累计伤害最高者`（只作为落库归属的锚点）、`persistent.publicAt = 落地`（立即公开），不写 `reservedFor`，只写名单。
5. 抽签结果在结算时固定，重启按落库记录恢复，不重抽。

### 5.5 归属队伍

在击杀时按永久角色编号查 `Parties.partyOf`，计入保留席位的离线成员。取各队有效参战成员贡献分之和最高者，仅用来读 `lootMode`。没有队伍时使用加权抽签。

## 6. 客户端

- 队伍面板加一个两态切换按钮（随机分配 / 全员拾取）：队长可点，队员只读；手机必须可点，不能只有快捷键。
- 掉落名称旁的倒计时使用服务器时钟。个人独占期内，归属人看到「你独享」，其他达标者看到「归属人独享」。独占结束后，达标者看到「你可优先拾取」，名单外的玩家始终能看到距公开还有多久。公开后恢复普通名称。
- 持久掉落的 `publicAt` 控制个人独占，`partyPublicAt` 控制达标者优先。两者可以不同，尤其是全员拾取的巨龙装备。点击名称和点击模型走同一个接近物品的入口。
- 收到 `partyState` 时同步按钮状态，不做本地预测。

## 7. 测试清单

| 文件 | 用例 |
|---|---|
| `shared/test/loot.test.ts` | `pickRandomOwner`：优先可装备、全员不可装备、空列表；`pickDamageOwner`：按伤害加权、全部为 0 时不崩 |
| `server/test/parties.test.ts` | 非队长改模式返回 `notLeader`；队长切换后所有队员收到新的 `partyState.lootMode`；精锐 `random` 模式 10 秒内只有归属人能捡、到点后队友能捡、30 秒后外人能捡；`free` 模式没有 `reservedFor`；试炼场名单只有击杀者本人。**P0 那条“精锐和试炼场怪保留优先拾取”要按模式重写** |
| `server/test/loot.test.ts` | 归属窗口与名单叠加时的判定顺序；同一 tick 多人够得着时归属人优先于距离 |
| `server/test/dragonChallenge.test.ts` | 装备不在任何人的凭据里；落地带 `reservedFor` 与名单；重启恢复后窗口按剩余时间 |

## 8. 边界与异常

| 场景 | 规则 |
|---|---|
| 归属人 10 秒内没捡（走开、背包满、掉线） | 到点自动变全员拾取，不补偿 |
| 归属人背包满 | 按剩余容量部分拾取，余量留地，窗口照常计时 |
| 结算时队伍已解散 | 若无其他参战队伍，按伤害和贡献分加权抽归属人 |
| 结算后换队长或改模式 | 不影响已落地的掉落 |
| 达标者都不能装备 | 在全体达标者里抽 |
| 本次没有装备掉落 | 所有达标者都算能装备 |
| 巨龙无人达标 | 仍记录场次和地面装备，个人领奖凭据为零条。重试不会重复掉落 |
| 服务器重启 | 巨龙装备、归属人和剩余窗口随落库记录恢复；精锐与试炼场的掉落消失 |
| 没人捡 | 60 秒后消失，与普通掉落一致 |

## 9. 落地步骤

1. `shared/src/loot.ts` 与 `shared/test/loot.test.ts`。
2. 协议与类型：`party.ts`、`protocol.ts`、`constants.ts`、`entity.ts`、`pvpLoot.ts`。
3. `parties.ts`：模式存取、队长校验、`partyState` 同步。
4. `world.ts`：`canPickUp` 归属窗口、`lootOwner`、精锐与试炼场接入、巨龙装备落地；`dragonChallenge.ts` 去掉装备凭据。
5. 客户端：队伍面板按钮、掉落倒计时。
6. 文档：`README.md`、[组队](PARTY.md)、[巨龙公开首领](DRAGON_PUBLIC_BOSS.md)、`AGENTS.md`。
7. 验证：`pnpm typecheck`、`pnpm test`、机器人压测（未知实体 0、`skippedTicks` 0）；改了协议或同步逻辑再跑 `pnpm capacity`。

## 10. 已定决策

1. 普通怪掉落完全自由拾取，不写任何名单（已实现）。
2. 组队掉落只有两种模式，由队长切换：随机分配（默认）、全员拾取。
3. 两种模式掉落都落地；随机分配抽一名归属人独占 10 秒，到点自动变全员拾取。
4. 全员拾取：达标者 30 秒内可捡，之后对外公开。
5. 精锐和试炼场掉落沿用两种分配模式，资格按第 2.3 节冻结。
6. 无队伍时归属人按伤害和贡献分加权抽，其余与随机分配相同。
7. 巨龙的金币、徽记、余烬、材料保持进背包，只有装备走模式。
8. 不做 Need/Greed Roll、队长指定受益人、队内竞拍、坏运气保护和分配会话。

## 附：现有实现位置

- 掉落生成：[dropLoot](file:///D:/renrenmmo/packages/server/src/world.ts#L3032-L3042)、`spawnDrop`
- 拾取：[planPickUps](file:///D:/renrenmmo/packages/server/src/world.ts#L3147-L3170)、[canPickUp](file:///D:/renrenmmo/packages/server/src/world.ts#L3172-L3180)、[pickUpNearby](file:///D:/renrenmmo/packages/server/src/world.ts#L3182-L3213)
- 掉落索引：[DropGrid](file:///D:/renrenmmo/packages/server/src/drops.ts#L19-L90)（`persistent` / `pvp` 在 `publicAt` 之前按 `ownerId` 分桶，`publishDue` 到点移到共享桶）
- 落库恢复：[pvpLoot.ts](file:///D:/renrenmmo/packages/server/src/pvpLoot.ts#L22-L36)（`SavedLootStack`、`pvp_loot_transfers` 的 stacks 为 JSON）
- 巨龙：[finish](file:///D:/renrenmmo/packages/server/src/dragonChallenge.ts#L103-L138)、`grantDragonReward`
- 队伍：`server/src/parties.ts`（`request`、`state`、`publish`、`isLeader`、`memberCharacterIds`）
- 相关常量：`DROP_PICKUP_DELAY_MS` 600、`DROP_LIFETIME_MS` 60000、`PARTY_LOOT_PRIORITY_MS` 30000、`MONSTER_CONTRIBUTION_WINDOW_MS` 60000、`ANCIENT_DRAGON.reward.contributionRatio` 0.01、`privateDropMs` 120000、`PARTY_SIZE` 4

## 11. 实现记录（与本文的偏差）

1. **掉落表需要迁移**：本文原先以为 `pvp_loot_transfers` 的 stacks 是 JSON 列，实际掉落是展开写进 `pvp_drops` 的固定列，所以新增 `migrations/021_loot_party.sql`（`pvp_drops.party jsonb`）。名单和窗口按距结算时刻的毫秒保存，读库时换算成绝对时间，重启按剩余时间恢复。
2. **巨龙装备与整场原子落库**：不再通过 `dragonLoot` 挂到任意在线角色。`writeDragonBattle` 使用固定的 `dragon:<世界键>:<场次>` 掉落键，将装备堆与 `world_dragons`、`dragon_rewards` 同句提交；回执丢失重试仍读取同一堆的落库时间。落地窗口从数据库提交时间算起，无在线角色也能在重启后恢复；到期才清理。
3. **旧凭据保留装备**：`dragon_rewards.equipment` 里升级前未领取的装备仍按老规则直接进背包，新场次不再写这一列，`DragonReward.equipment` / `equipmentAffixes` 因此保留为可选字段。
4. **客户端提示不带名字**。服务器按永久角色编号给每位观察者标记 `pickupPriority`，归属人为 `owner`，其他达标者为 `eligible`，其余省略。客户端不解析归属人名字，也不接收整份名单。中途入场、跨格或重连沿用原来的截止时间。
5. `World.ownerPartyMode` 按击杀时的有效参战成员贡献分合计选队，无队伍时按第 2.3 节加权抽签。
