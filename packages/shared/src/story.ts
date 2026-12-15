import type { ItemId } from './items';
import type { Faction } from './villages';

export const STORY_TITLE = '裂隙余烬';
export const STORY_CLUE_IDS = ['patrol', 'water'] as const;
export type StoryClueId = typeof STORY_CLUE_IDS[number];
export interface StoryClue {
  id: StoryClueId;
  name: string;
  hint: string;
  discovery: string;
  model: ItemId;
}
export interface StoryContent {
  title: string;
  summary: string;
  briefing: Record<Faction, readonly string[]>;
  debrief: Record<Faction, readonly string[]>;
  clue?: StoryClue;
}

function huntChapter(title: string, summary: string, ending: string, directions?: Record<Faction, string>): StoryContent {
  return {
    title, summary,
    briefing: { stonewatch: [directions?.stonewatch ?? summary], tidebound: [directions?.tidebound ?? summary] },
    debrief: { stonewatch: [ending], tidebound: [ending] },
  };
}

/** 文本随章节解锁。回顾只能使用已完成章节，不能把整部故事一次显示给新角色。 */
export const STORY_CONTENT: readonly StoryContent[] = [
  {
    title: '林边警报', summary: '狼群反常地逼近村庄。保护村民，查明这次异常的来由。',
    briefing: {
      stonewatch: ['林边的灰脊狼已经逼近村口。我们守着山口，也要守住身后的家园。',
        '请清理八只灰脊狼，再去村口查阅巡逻记录。我们需要知道狼群为何突然靠近，不能让村民贸然外出。'],
      tidebound: ['渡口的村民接连遇见狼群，往来的旅人已经不敢出村。潮帆之下的每个家园都需要保护。',
        '请清理八只灰脊狼，并查看村口的巡逻记录。先保护通路，再弄清是什么改变了它们的习性。'],
    },
    debrief: {
      stonewatch: ['村口暂时安全了。巡逻记录显示，狼群的异常活动与河岸的变化相连。',
        '我们失去过太多人，不能放任危险逼近家园。下一步要检查取水处，确认村民喝的水是否安全。'],
      tidebound: ['旅人终于能走过村口了。巡逻记录把狼群的反常活动指向河岸。',
        '只驱赶野兽还不够，我们需要找到原因。下一步去检查水样，把线索留住，才能找到长久的办法。'],
    },
    clue: { id: 'patrol', name: '巡逻记录', model: 'scroll', hint: '查看巡逻留下的记录，查明狼群的异常动向。',
      discovery: '几次狼群逼近村庄的记录，都伴随着河岸附近的异常动静。巡逻者还记下了取水人对河水变浑的抱怨。' },
  },
  {
    title: '浑浊之水', summary: '河水变得浑浊，软泥在近郊滋生。调查污染，寻找它与遗迹的联系。',
    briefing: {
      stonewatch: ['取水人发现河水浑浊，村外也滋生了沼泽软泥。必须先把危险隔在村外。',
        '请清理十只沼泽软泥，检查本岸留存的浑浊水样。查清原因前，我们会提醒村民避开受污染的水源。'],
      tidebound: ['河水变浑和软泥滋生也许来自同一个原因。旧封印未必还能像过去那样保护河谷。',
        '请清理十只沼泽软泥，检查本岸的浑浊水样。我们会谨慎保存发现，不让探索的代价落到毫无准备的村民身上。'],
    },
    debrief: {
      stonewatch: ['水中的异常沉积物，与遗迹旧记录中的描述相似。危险正在从过去封闭的地方向外扩散。',
        '先保护取水与补给，再调查旧商路上蔓延的孢子。我们必须阻止更多家园受到影响。'],
      tidebound: ['水样里的沉积物，与遗迹旧记录中的描述相似。封闭道路并不能让污染停下。',
        '我们会保留这份发现。旧商路又传来孢子蔓延的消息，下一步要查清异常如何扩散，两村都不能置身事外。'],
    },
    clue: { id: 'water', name: '浑浊水样', model: 'wooden_bucket', hint: '检查取水处留存的水样，辨认污染的痕迹。',
      discovery: '水样静置后留下异常沉积物，其形态与遗迹旧记录的描述相似。污染并未停在河里，沿旧商路也出现了蔓延的迹象。' },
  },
  huntChapter('孢子的蔓延', '异变沿旧商路扩散，两个村庄都受到影响。', '沿商路扩散的孢子表明，异常已经越过河岸，两个村庄面临共同的威胁。'),
  huntChapter('断粮的商路', '荒原蛮牛阻断补给，清理商路，了解商人与铁匠的处境。', '补给的争夺加深了两村的矛盾，但工匠仍传承着相同的技艺，工坊手枪也是这段共同历史的一部分。'),
  huntChapter('哨站余音', '南部边境哨站附近出现了游荡幽魂，或许能从它们身上找到失踪守军的线索。',
    '旧哨站的记录证明，石溪村与晨渡村的守军曾并肩守护这里。', {
      stonewatch: '从石溪村沿西岸南下，不必过桥。到西境哨站西北约 60 米处寻找游荡幽魂。',
      tidebound: '从晨渡村沿东岸南下，不必过桥。到东境哨站西北约 50 米处寻找游荡幽魂。',
    }),
  huntChapter('未归的守军', '面对未能归来的骷髅幽魂，查明灾变中守军的去向。', '灾变中的守军没有逃跑。他们为守住封印付出了生命。'),
  huntChapter('裂隙彼端', '裂隙恶魔显现，查清异常的源头。', '异常指向南三桥下苏醒的裂隙。石溪守望主张重新封闭，晨潮同盟希望研究修复之法，双方再次产生分歧。'),
  huntChapter('南三桥的守望者', '远古巨龙盘踞南三桥，河谷需要冒险者迎战。', '远古巨龙曾是封印的守护者，如今已被裂隙侵蚀。击败它只能暂时压制威胁，封印深处仍有未解的秘密。'),
];

export function storyClue(chapter: number): StoryClue | undefined { return STORY_CONTENT[chapter]?.clue; }

export type StoryRequest =
  | { t: 'storyAccept'; chapter: number }
  | { t: 'storyInspect'; chapter: number; id: string }
  | { t: 'storyClaim'; chapter: number };
export type StoryErrorReason = 'bagFull' | 'unavailable' | 'moving' | 'outOfRange' | 'notReady';
export const STORY_ERRORS: Record<StoryErrorReason, string> = {
  bagFull: '请为导师发放的初始装备留出背包空格，骑士需要两格，其他职业需要一格。',
  unavailable: '当前无法进行这项剧情操作，请查看最新任务进度。', moving: '请站定后再操作。',
  outOfRange: '请走到对应地点附近，并确认中间没有障碍。', notReady: '请先完成本章的接令、讨伐与调查目标。',
};
