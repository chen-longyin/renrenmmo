import { cloneSlots, putInBag, takeFromBag } from './bag';
import type { Bag } from './bag';
import { Terrain } from './map';
import type { GameMap } from './map';
import type { Point } from './pathfinding';
import type { Discovery } from './worldLayout';
import type { WorldSites } from './worldObjects';

export const FOREST_SITES = [
  ['pine', '松林伐木场'], ['slope', '北坡木场'], ['birch', '白桦营地'], ['dew', '晨露树桩'],
] as const;
export const TREES_PER_SITE = 4;
export const TIMBER_REGROW_MS = 600_000;
export const HEARTH_BURN_MS = 600_000;
export const FIREWOOD_PER_LOG = 2;
export type CampAction = 'split' | 'light';
export type ForestryAction = 'chop' | CampAction;
export type CampRequest = { t:'campAction'; id:string; action:CampAction; requestId:number };
export function forestWorldKey(seed:number) { return 'forest:1:'+seed; }

/** 在副本上整笔检查。劈掉最后一根原木腾出的格子可以放柴，放不下两份就不扣料。 */
export function prepareForestry(bag:Bag, action:ForestryAction): Bag | 'materials' | 'bagFull' {
  const next = {...bag,slots:cloneSlots(bag.slots)};
  if (action==='light') return takeFromBag(next,'firewood',1) ? next : 'materials';
  if (action==='split' && !takeFromBag(next,'wood_log',1)) return 'materials';
  const count = action==='split' ? FIREWOOD_PER_LOG : 1;
  return putInBag(next,action==='split' ? 'firewood' : 'wood_log',count)===count ? next : 'bagFull';
}

const dist = (a:Point, b:Point) => Math.hypot(a.x-b.x,a.z-b.z);
const directions = [[0,1],[1,0],[-1,0],[0,-1]];

/** 先完成原地形、矿脉和故事点，再选用已有树木。树桩沿用树的阻挡，营火落在空地上，不改通行图。 */
export function placeForestry(map:GameMap, sites:WorldSites, discoveries:Discovery[]) {
  const {size,blocked,terrain} = map;
  const dry = (x:number,z:number) => {
    if (x<1 || z<1 || x>=size-1 || z>=size-1) return false;
    const i=Math.floor(z)*size+Math.floor(x);
    return !blocked[i] && terrain[i]!==Terrain.Water && terrain[i]!==Terrain.Bridge;
  };
  const clear = (p:Point) => sites.objects.every(o=>dist(p,o)>4.5 && dist(p,o.at)>3) &&
    (sites.story??[]).every(o=>dist(p,o)>5) && sites.props.every(o=>dist(p,o)>2);
  for (const [key,name] of FOREST_SITES) {
    const center = discoveries.find(d=>d.name===name)!;
    const order = (a:Point,b:Point) => dist(a,center)-dist(b,center) || a.z-b.z || a.x-b.x;
    const pads:Point[] = [];
    for (let dz=-12;dz<=12;dz++) for (let dx=-12;dx<=12;dx++) {
      const p={x:Math.floor(center.x)+dx+.5,z:Math.floor(center.z)+dz+.5};
      if (dist(p,center)<3 || dist(p,center)>12) continue;
      let open = true;
      for (let i=-1;i<=1 && open;i++) for (let j=-1;j<=1;j++) {
        const x=p.x+i, z=p.z+j;
        if (!dry(x,z) || terrain[Math.floor(z)*size+Math.floor(x)]===Terrain.Road) { open=false; break; }
      }
      if (open) pads.push(p);
    }
    const approach = (p:Point) => ({x:p.x-1,z:p.z+1.25});
    // 景点北侧有遮雨棚，默认镜头下会同时遮住火塘和角色。优先选南侧空地，
    // 验证站位与火塘两处的间距，避免操作点贴在货车或木箱上。
    const suitable = (p:Point) => clear(p) && clear(approach(p)) &&
      !(p.z < center.z + .5 && Math.abs(p.x-center.x)<5 && p.z>center.z-6);
    pads.sort(order);
    const fire = pads.find(p=>p.z>=center.z+.5 && suitable(p)) ?? pads.find(suitable);
    if (!fire) throw Error(name+'缺少营火空地');
    sites.objects.push({...fire,id:'hearth_'+key,kind:'hearth',model:'FirePit',name:'野外营火',
      at:approach(fire)});
    const trees = map.obstacles.filter(o=>o.kind==='tree' && Math.abs(o.x-center.x)<36 && Math.abs(o.z-center.z)<36)
      .map(o=>({x:o.x+.5,z:o.z+.5,height:o.h})).sort(order);
    let count=0;
    for (const tree of trees) {
      if (dist(tree,center)>36 || !clear(tree)) continue;
      const facing=directions.find(([dx,dz])=>dry(tree.x+dx,tree.z+dz));
      if (!facing) continue;
      const [dx,dz]=facing;
      sites.objects.push({id:'timber_'+key+'_'+String.fromCharCode(97+count),kind:'timber',
        name:'可伐林木',model:key==='birch' || key==='dew' ? 'Birch_4' : 'Pine_4',
        x:tree.x,z:tree.z,treeHeight:tree.height,at:{x:tree.x+dx*1.13,z:tree.z+dz*1.13}});
      if (++count===TREES_PER_SITE) break;
    }
    if (count!==TREES_PER_SITE) throw Error(name+'缺少可采林木');
  }
}
