# 装备词条与符文：吸血 / 暴击 / 反甲 / 仇恨（开发说明）

对应 PR：`feat/equipment-affixes`。给装备加词条与铁匠洗练，并落地暴击、吸血、反甲三种战斗效果。词条来源后来改成符文：掉落不再自带词条，铁匠按配方刻符文，玩家自行镶嵌。仇恨系统上线后多了第四种效果「威慑」，它只影响怪物目标，不进战斗属性。

## 为什么做

装备原本只有「攻击、护甲、脱战回复」三种固定属性，成长只是数值线性叠加，缺少玩法选择。目标是让「剑 = 暴击率、锤 = 暴击伤害、斧 = 吸血、板甲 / 盾 = 反甲」成为可读的构筑方向，同时不破坏现有的 4–5 人巨龙战和 PvP 平衡。

## 数值

基础：全员 **5% 暴击率、150% 暴击伤害**，词条在此基础上叠加。

| 词条 | 1 档 | 2 档 | 3 档 | 汇总上限 | 单次上限 |
| --- | --- | --- | --- | --- | --- |
| 暴击率 | +2% | +4% | +6% | 50% | — |
| 暴击伤害 | +10% | +20% | +30% | 250% | — |
| 吸血 | +2% | +3% | +4% | 15% | 自身最大生命 4% |
| 反甲 | +3% | +5% | +7% | 30% | 自身最大生命 5% |
| 仇恨 | +10% | +20% | +30% | 50%（`THREAT_RUNE_CAP`） | — |

- [职业军装](MILITARY_SETS.md)每件 **1 个镶嵌槽**，职业散件、拾荒者及其余装备每件 **2 个镶嵌槽**。改制双孔装备时须先拆至最多一枚，同一件不能镶两枚同种符文。
- 档位上限由品质决定：普通 1 档、精良 2 档、稀有与传说 3 档（`affixMaxTier`）。
- 汇总上限在现有装备量下到不了，只是防极端叠加的安全网。
- **PvP 中吸血与反甲减半**（`PVP_AFFIX_FACTOR`）。
- 暴击期望伤害只 +2.5%，波动可接受。

## 战斗结算

- **暴击**：在 `playerAttack` 的所有加成之后（等级倍率 → 战意爆发 → 蓄力重击 → 破甲 → 破甲怪物加成 → 手枪移动惩罚）roll，命中则伤害 × 暴击伤害并置 `skillFx.crit`。所以蓄力重击、战意爆发都能被暴击放大。
- **吸血**：按**实际造成**的伤害回复，单次不超过自身最大生命的 4%，并广播 `heal`（`source: 'lifesteal'`）。
- **反甲**：只对 `damageKind === 'melee'` 生效；反弹量按**减伤前**的伤害计算，坚守期间翻倍，并让攻击者破甲 2 秒（比破甲打击的 6 秒短，避免被动常驻破甲）。首领的吐息 / 震地不触发反甲。
- 反弹伤害走**独立**的 `applyReflectedDamage`：直接扣血 + 广播 `hit`（`skillFx.thorns`）+ 必要时 `kill()`，**不调用 `dealDamage`**，因此不递归，也不会触发吸血或对方的反甲。
- 反甲反弹在同阵营切磋中只把对手打到剩 1 点血并判负（`duels.defeated`），不会真的击杀。

## 数据模型：轻量实例化

`Equipment` 仍然是「装备位 → 物品 ID」的映射，不改成实例对象，避免改动大量客户端 view 代码。词条单独保存：

- 装备位词条：与 `Equipment` 平行的 `AffixMap = Partial<Record<EquipSlot, readonly Affix[]>>`。
- 背包格子词条：`BagStack.affixes?`。带词条的装备每格一件，**不与同名装备合并**（`putInBag` 遇到词条只占空格，且 `count` 必须为 1）。

同款装备按物品、强化等级、符文和独立宝石逐项比较。强化、宝石或符文不同就可以直接交换，旧装备连同自身的强化和符文回到所选背包格。整理背包时也要比较符文。镶嵌、拆卸只更新格子的 `affixes`，保留 `enhance`。

## 符文与镶嵌

- **词条只来自符文**：掉落、宝箱、巨龙奖励、功勋兑换和商店购买都不再抽词条，`rollAffixes` / `rollAffixList` 已删除。旧存档与旧巨龙场次里的词条照常读取，可以直接拆成符文。
- **野外符文**　普通野怪有 1% 概率掉落Ⅰ档符文。精锐有 2.5% 概率掉落，随后按 70%／30% 选择Ⅰ／Ⅱ档。五个种类等概率，使用独立随机源。地面拾取按原分配规则直接存入符文袋，袋满保留掉落。主手[宝石孔](MINING_AND_SMITHING.md)与符文槽独立。
- **刻符文**：铁匠「符文工坊」按 `RUNE_RECIPES` 收一次材料（`runeRollProblem` / `payRuneRoll`），`rollRuneCandidates` 抽三个种类互不相同的候选，服务器在材料落库确认后才发 `runeOffer`；玩家三选一（`runeChoose`）存进符文袋，其余作废。重新刻会作废当前候选，材料不退。
- **镶嵌与拆卸**：免费、随时可换，规则在 `socketProblem` / `unsocketProblem` / `socketRune` / `unsocketRune`；目标可以是背包格或已穿戴部位（`RuneTarget`）。结果随已确认的 `inv` 与 `equipment` 一起发布。
- **符文袋**：`RunePouch` 按「种类_档位」计数，不占背包格子，随角色物品事务一起落库（`characters.runes`）。
- **五种符文**：锋锐、裂伤、汲血、棘甲、威慑。候选池从 4 种变成 5 种后，每次仍抽三个种类互不相同的候选，所以指定某一种出现的单次概率从 3/4 降到 3/5。
- **威慑（仇恨）符文**：数值在 `shared/src/threat.ts` 的 `THREAT_RUNE_VALUES`，汇总用 `threatRuneBonus(affixes)` 并夹到 `THREAT_RUNE_CAP`；威慑放大伤害仇恨和已参战怪物的有效治疗仇恨。怪物主动索敌时要先确认可以追到目标，威慑不改变寻路判定、重试间隔和初始仇恨。不会提高嘲讽的固定增量、承伤分或掉落权重，也不进入 `combatStats`。

## 代码地图

### shared

| 文件 | 内容 |
| --- | --- |
| `affixes.ts`（新增） | `AffixKind` / `Affix`（含 `threat`）、`AFFIX_VALUES`（`threat` 取 `THREAT_RUNE_VALUES`）、`AFFIX_CAPS`、`BASE_CRIT_RATE` / `BASE_CRIT_DAMAGE`、`MAX_AFFIXES`、`LIFESTEAL_CAP_PER_HIT`、`THORNS_CAP_PER_HIT`、`THORNS_ARMOR_BREAK_MS`、`PVP_AFFIX_FACTOR`、`affixValue`、`sameAffixes`、`readAffixList`、`lifestealHeal`、`thornsDamage` |
| `threat.ts`（新增） | 仇恨常量与纯函数：`THREAT_RUNE_VALUES`、`THREAT_RUNE_CAP`、`threatRuneBonus`、`addThreat`、`decayThreat`、`chooseThreatTarget`、`threatThreshold` |
| `runes.ts`（新增） | `RuneId` / `RunePouch`、`runeId` / `parseRuneId`、`readRune` / `readRunePouch`、`runeSockets`、`RUNE_RECIPES`、`runeRollProblem` / `payRuneRoll`、`rollRuneCandidates`、`socketProblem` / `unsocketProblem` / `socketRune` / `unsocketRune`、`addRune`、`RuneTarget` / `readRuneTarget`、`RUNE_ERRORS`；`runesCarriedByForge` 仅保留历史测试，不再有生产调用 |
| `items.ts` | `AffixMap`、`affixMaxTier`、`readAffixes`、`readAffixMap`、`equipmentAffixesWithItem`、`combatStats(gear, affixes)` |
| `bag.ts` | `BagStack.affixes`、`putInBag(bag, item, count, affixes?)`、`prepareEquipFromBag` / `equipFromBag` / `unequipToBag` 传词条、`takeStackFromBag`、`cloneSlots` 深拷贝、**`sortBag` 改为按格子排序** |
| `interactions.ts` | `prepareForge` 输出格沿用输入格上镶着的符文，并返回新装备带不走的 `returnedRunes`；洗练相关的 `REFORGE_GOLD` / `prepareReforge` 已删除 |
| `relics.ts` | `warehouseTransfer` 整格搬移保留词条；`exchangeMerit(bag, merit, id)` 不再抽词条 |
| `protocol.ts` | `SkillHitFx.crit` / `thorns`、`DropInfo.affixes`、`inv.equipmentAffixes` / `inv.runes`、`heal.source`、客户端消息 `runeRoll` / `runeChoose` / `runeSocket` / `runeUnsocket`，服务端 `runeOffer` / `runeError` |

### server

| 文件 | 内容 |
| --- | --- |
| `world.ts` | 构造函数第 6 / 7 个参数 `affixRandom`（符文候选）、`critRandom`；`PlayerProfile.equipmentAffixes` / `runes`；`join` 用 `readAffixMap` + `combatStats(equipment, equipmentAffixes)`；`equip` / `unequip`；`spawnDrop` / `restoreLoot` / `scatterDrop`；拾取、丢弃、购买、巨龙奖励、`lootKey(transferId, item, index)`、`sendInventory`（带 `runes`）、`transferLoot`（确认时用 `sameAffixes` 判断是否重算属性）、`runeRoll()` / `runeChoose()` / `runeSocket()` / `runeUnsocket()`、`playerAttack` 暴击、`dealDamage`（`raw` / `guarded`、吸血、反甲）、`applyReflectedDamage` |
| `worldInteractions.ts` | 构造函数新增 `affixRandom`；`rollRunes()`；宝箱不再抽词条；`welcome()` 补发未选的候选 |
| `characters.ts` | `CharacterState` / `SavedCharacter.equipmentAffixes` / `runes`，读写 `characters.equipment_affixes` 与 `characters.runes` |
| `pvpLoot.ts` | `LootStack.affixes`；`lootKey` 加序号；写入 `pvp_drops.affixes`；角色物品事务同时写 `runes` |
| `entity.ts` | `Player.equipmentAffixes` / `publishedAffixes` / `runes` / `runeOffer`；`Drop.affixes` |
| `index.ts` | `case 'runeRoll'` / `'runeChoose'` / `'runeSocket'` / `'runeUnsocket'` |
| `migrations/017_equipment_affixes.sql` | `characters.equipment_affixes jsonb`、`pvp_drops.affixes jsonb` |
| `migrations/018_dragon_reward_affixes.sql` | `dragon_rewards.equipment_affixes jsonb`，旧场次的巨龙装备词条随凭据保存（新场次不再抽词条） |
| `migrations/022_runes.sql` | `characters.runes jsonb`，符文袋 |

### client

`itemTooltip.ts`（词条行与装备对比 delta、`setEquipment`、`equipmentSlotTooltipRequest`）、`hud.ts`、`bag.ts`（装备详情的符文槽、镶嵌 / 拆卸按钮）、`bagActions.ts`、`game.ts`（`onHeal` 的 `source`、暴击 / 反伤飘字、`onInventory` 带词条与符文袋、`runeOffer` / `runeError`）、`forgePanel.ts` + `interactionView.ts`（符文工坊页、候选与消息）、`style.css`（`.damage-text.crit` / `.thorns`、`.heal-text.lifesteal`、`.forge-runes` / `.rune-sockets`）。

## 随机源隔离

符文候选和暴击各用独立注入的随机源（`affixRandom`、`critRandom`），**绝不能复用 `lootRandom` 或 `interactionRandom`**，否则 `loot.test.ts` 依赖的固定掉落序列会变。断言精确伤害的测试统一注入 `affixRandom = () => 0`、`critRandom = () => 1`。

## 存档与版本

- 上线前必须先执行迁移 `017_equipment_affixes.sql` 与 `022_runes.sql`，并与代码同批发布。
- 旧存档零迁移：`readAffixes` 缺字段返回空数组；没有 `bag_slots` 的旧档展开为无词条装备；旧角色没有 `runes` 列时按空符文袋处理。
- `lootKey` 必须带序号：同一笔交易里同种装备可能有多件（词条不同），否则会撞键。
- 符文上线时协议 27 → 28（`GAME_PROTOCOL_VERSION`），不修改地图布局版本。仇恨系统上线时协议 28 → 29，同样不动地图布局版本。

## 测试

- 新增 `shared/test/affixes.test.ts`（13 项）与 `server/test/affixes.test.ts`（10 项，含「切磋中的反甲只判负，不会真的击杀对手」）。
- 仇恨符文与候选池在 `shared/test/threat.test.ts`（加成、上限 0.5、不进战斗属性、三个候选种类不重复）与 `server/test/threat.test.ts`（符文乘在伤害仇恨上）。
- `armory` / `firearms` / `combat` / `combatSkills` / `equip` / `loot` / `shop` / `pvp` / `skillVisuals` / `progression` 等既有测试已适配新签名并注入固定随机源。
- 全量 `npx vitest run`、`pnpm typecheck`、`pnpm build`。

## 已知取舍

- 装备位与背包格子是两份词条状态，新增涉及装备搬运的路径时必须补「词条不丢」的回归测试（装备 / 卸下 / 交换 / 整理 / 存仓 / 强化 / 丢弃 / 出售）。
- 反甲的 2 秒破甲对近战怪偏强，靠 PvP 减半和 5% 单次上限兜底；实测过强可以降到 1 秒。
- 符文可以免费拆下来换到别的装备上，所以平衡闸门只有槽位数和品质档位上限；调整强度时先改 `RUNE_RECIPES` 的费用与档位权重。
