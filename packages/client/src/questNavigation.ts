import { CLIENT_MOVE_DISTANCE, CLIENT_QUEST_INTERACTION_RANGE, CLIENT_QUEST_STAND_DISTANCE } from '@mmo/shared';
import type { GameMap, Pathfinder, Point } from '@mmo/shared';
import { bridgeRoute, longRoute } from './longRoute';

// 端点计算与服务器纠正会有小量误差，分段不要恰好顶着单次移动上限。
const LEG_LENGTH = CLIENT_MOVE_DISTANCE - 1;
const ARRIVAL_DISTANCE = .25;
type Move = (x: number, z: number) => boolean;
export type NavigationProblem = 'unreachable' | 'rejected' | 'interrupted';
export type NavigationResult = 'idle' | 'moving' | 'arrived' | NavigationProblem;

export const NAVIGATION_PROBLEMS: Record<NavigationProblem, string> = {
  unreachable: '暂时找不到前往该地点的路线，请靠近后重试。',
  rejected: '无法开始前往该地点的移动，请换个位置后重试。',
  interrupted: '途中移动未能完成，导航已停止，请重新选择目的地。',
};

/** 沿可走的完整路线切段，不能把远处目标直接截到墙或河里。 */
function splitRoute(path: readonly Point[]): Point[] {
  const legs: Point[] = [];
  let from = path[0], remaining = LEG_LENGTH;
  for (const to of path.slice(1)) {
    let length = Math.hypot(to.x - from.x, to.z - from.z);
    while (length > remaining) {
      const ratio = remaining / length;
      from = { x: from.x + (to.x - from.x) * ratio, z: from.z + (to.z - from.z) * ratio };
      legs.push(from); remaining = LEG_LENGTH;
      length = Math.hypot(to.x - from.x, to.z - from.z);
    }
    remaining -= length; from = to;
  }
  if (!legs.length || Math.hypot(from.x - legs.at(-1)!.x, from.z - legs.at(-1)!.z) > 1e-6) legs.push(from);
  return legs;
}

/** 只规划普通 moveTo 意图；当前位置与移动是否成功仍由现有预测和服务器确认。 */
export class QuestNavigation {
  private legs: Point[] = [];
  private index = 0;

  constructor(private readonly pathfinder: Pick<Pathfinder, 'findPath' | 'lineOfSight'>,
    private readonly map?: GameMap) {}

  get active(): boolean { return this.legs.length > 0; }

  clear(): void { this.legs = []; this.index = 0; }

  start(from: Point, target: Point, move: Move): 'moving' | 'unreachable' | 'rejected' {
    this.clear();
    const distance = Math.hypot(target.x - from.x, target.z - from.z);
    const near = distance <= CLIENT_QUEST_INTERACTION_RANGE && this.pathfinder.lineOfSight(from.x, from.z, target.x, target.z);
    // 已在交互距离内也下达一次原地停止，以取消之前尚未走完的路线。
    const path = near ? [{ ...from }, { ...from }] :
      (this.map && bridgeRoute(this.map, this.pathfinder, from, target)) ??
      this.pathfinder.findPath(from.x, from.z, target.x, target.z) ??
        (this.map ? longRoute(this.map, this.pathfinder, from, target) : null);
    if (!path) return 'unreachable';
    if (!near) {
      const previous = path[path.length - 2], end = path.at(-1)!;
      const length = Math.hypot(end.x - previous.x, end.z - previous.z);
      const ratio = length > 0 ? Math.min(CLIENT_QUEST_STAND_DISTANCE / length, 1) : 0;
      path[path.length - 1] = { x: end.x + (previous.x - end.x) * ratio, z: end.z + (previous.z - end.z) * ratio };
    }
    this.legs = splitRoute(path);
    return this.issue(move);
  }

  /** 地图点击要抵达精确终点，无需像任务交互那样提前停在 NPC 面前。 */
  walkTo(from: Point, target: Point, move: Move): 'moving' | 'unreachable' | 'rejected' {
    this.clear();
    const path = this.pathfinder.findPath(from.x, from.z, target.x, target.z);
    if (!path) return 'unreachable';
    this.legs = splitRoute(path);
    return this.issue(move);
  }

  update(self: Point, moving: boolean, move: Move): NavigationResult {
    if (!this.active) return 'idle';
    if (moving) return 'moving';
    const destination = this.legs[this.index];
    // 移动被拒绝或纠正到别处后不能每帧重发，也不能继续前往旧端点。
    if (Math.hypot(self.x - destination.x, self.z - destination.z) > ARRIVAL_DISTANCE) {
      this.clear(); return 'interrupted';
    }
    if (++this.index === this.legs.length) { this.clear(); return 'arrived'; }
    return this.issue(move);
  }

  private issue(move: Move): 'moving' | 'rejected' {
    const point = this.legs[this.index];
    if (move(point.x, point.z)) return 'moving';
    this.clear(); return 'rejected';
  }
}
