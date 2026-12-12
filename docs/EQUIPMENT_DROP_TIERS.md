# 装备按怪物等级分档掉落（开发说明）

v0.25.0 的穿戴等级与掉落分开判断。玩家可以提早拾取、试穿、存仓，达到等级后穿戴。换装与升级节奏见[成长测算](GROWTH_BALANCE.md)。

## 结算顺序

1. 以最高伤害贡献者的职业选择当级套装，未找到角色时按战士计算。六阶命中率为 40%／30%／16%／6%／2%／1.5%，部位等概率。
2. 未命中套装再抽一次通用池。用同一个随机数依次扣除符合等级的档位概率，命中后在池内等概率抽一件。只有一、二阶通用池还包含本职业的套装件。
3. 抽出前四阶套装件时，检查贡献最高者穿戴、背包和仓库中是否已有同款，以及匹配队友的缺件情况。若本人已有且无人缺这件，使用独立随机源保留 20%。过滤后不再抽取装备，并保持原掉落随机序列。判定范围见[成长测算](GROWTH_BALANCE.md)。
4. 青铜剑、法师武器、拾荒者与巨龙等额外途径独立，击杀一次仍可能掉落多件。

## 通用装备池

| 档位 | 怪物等级 | 条件概率 | 掉落池 |
| --- | --- | --- | --- |
| 1 阶 | 1–6 级 | 10% | 1 阶剑、斧、锤、橡木圆盾与 15 件 1 阶护甲、同职业 1 阶套装 5 件，共 24 件 |
| 2 阶 | 4–12 级 | 3% | 2 阶剑、斧、锤、巡路手枪、铁箍鸢盾与 15 件 2 阶护甲、同职业 2 阶套装 5 件，共 25 件 |
| 3 阶 | 10–18 级 | 1.2% | 3 阶剑、斧、锤、护卫手枪、黎明塔盾，共 5 件 |
| 4 阶 | 15–24 级 | 0.6% | 4 阶剑、斧、锤、哨卫短铳，共 4 件 |
| 5 阶 | 20–29 级 | 0.45% | 5 阶剑、斧、锤、守誓手铳，共 4 件 |
| 6 阶 | 25–30 级 | 0.35% | 6 阶剑、斧、锤、斥候快铳、守桥鸢盾与三件 25 级护甲，共 8 件 |
| 7 阶 | 30 级 | 0.25% | 7 阶剑、斧、锤、裂隙重铳、遗迹塔盾与三件 30 级胸甲，共 8 件 |

- 青铜剑仍是 5%，但只有 1–6 级怪会掉（`SWORD_DROP_MAX_LEVEL`）。随机数照读，只是高等级怪永远不命中，这样既有掉落测试的固定序列不用改。
- 杂物池改成**单件掉率**：`FIELD_LOOT_ITEM_CHANCE`、`TREASURE_LOOT_ITEM_CHANCE`、`FIRE_TREASURE_LOOT_ITEM_CHANCE`，总概率 = 单件掉率 × 池内物品数。以后往池里增删物品，不会连带改动其它物品的爆率。
- 原来的「按怪物种类掉手枪」和「25 / 30 级怪掉 6 / 7 阶」两段特判已删除，统一进档位表。

## 代码地图

| 位置 | 内容 |
| --- | --- |
| `shared/src/constants.ts` | `EQUIPMENT_DROP_TIERS`（档位、等级区间、掉率）、`FIELD_LOOT_ITEM_CHANCE` / `TREASURE_LOOT_ITEM_CHANCE` / `FIRE_TREASURE_LOOT_ITEM_CHANCE`、`SWORD_DROP_MAX_LEVEL` |
| `shared/src/items.ts` | `FIELD_LOOT` / `TREASURE_LOOT` 过滤掉带 `slot` 的装备；`EQUIPMENT_DROP_POOLS`；`equipmentDrop(level, random, setRandom, classId)` |
| `server/src/world.ts` | `dropLoot()` 末尾调用 `equipmentDrop`，经重复套装判定后生成掉落 |

## 掉落随机数顺序

`dropLoot` 读取 `lootRandom` 的顺序保持不变，装备档位 roll 追加在最后（顺序与 `AGENTS.md` 记录的一致）。单测按固定序列给数时，新增掉落不会影响前面的金币、药水、剑、杂物、徽记和材料。

## 验证

- `npx vitest run packages/server/test/loot.test.ts`、`armory.test.ts`、`advancedItems.test.ts`
- 全量 `pnpm test`、`pnpm typecheck` 与 `pnpm balance`

## 后续调整

- 档位表是纯数据，调数值只改 `EQUIPMENT_DROP_TIERS`；掉落池只改 `EQUIPMENT_DROP_POOLS`。
- 想加保底或按累计击杀数补偿时，在 `equipmentDrop` 里加，不要改杂物池。
- 青铜剑可在商店购买，也会从 1–6 级怪物身上以独立的 5% 概率掉落；工坊手枪只在商店出售，两者都不在分档装备池里。
