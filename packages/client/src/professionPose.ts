import { Object3D, Vector3, Quaternion, MathUtils } from 'three';

type Joint = { node: Object3D; original: Quaternion };
const ease = (t: number) => MathUtils.smoothstep(t,0,1);
const pulse = (t: number, peak: number) => t <= peak ? ease(t / peak) : ease((1-t)/(1-peak));

/** 每段从起手计时。图鉴采样、游戏手臂、弹道和反馈共用这条时间轴。 */
const basicShot = { releaseMs: 150, cycleMs: 630, count: 1 };
export const BOW_SHOTS = {
  attack: basicShot, multiShot: basicShot,
  powerShot: { releaseMs: 180, cycleMs: 850, count: 1 },
  flurry: { releaseMs: 120, cycleMs: 400, count: 3 },
} as const;
export type BowShot = keyof typeof BOW_SHOTS;
export const BOW_FLIGHT_MS = 160;
export function isBowShot(id: string): id is BowShot { return Object.hasOwn(BOW_SHOTS, id); }

/** 七阶手持模型的局部原点都是握点。挂在手持副本上，继承体型、转向和抬弓姿势。 */
export function mountBowRelease(bow: Object3D): Object3D {
  const point = new Object3D();
  point.name = 'BowRelease';
  bow.add(point);
  return point;
}

/** 人形动作在基础步态采样后叠加。手腕目标按本人臂长缩放，双脚继续跟随移动。 */
export class ProfessionPose {
  private readonly joints: Joint[];
  private applied = false;
  private elapsed = 0;
  private action = '';
  private length = 0;
  private readonly left: Object3D[];
  private readonly right: Object3D[];
  private readonly spine: Object3D;
  private readonly q = new Quaternion();
  private readonly facing = new Quaternion();
  private readonly shoulder = new Vector3();
  private readonly elbow = new Vector3();
  private readonly end = new Vector3();
  private readonly aim = new Vector3();
  private readonly pole = new Vector3();

  constructor(model: Object3D) {
    const arm = (side: string) => ['upperarm','lowerarm','hand'].map(n=>model.getObjectByName(n+'_'+side)!);
    this.left=arm('l'); this.right=arm('r');
    this.spine=model.getObjectByName('spine_02')!;
    this.joints=[this.spine,...this.left,...this.right].filter(Boolean).map(node=>({node, original:new Quaternion()}));
  }
  start(id: string): void {
    this.action=id;
    this.elapsed=id ? 0 : 1;
    this.length=isBowShot(id) ? BOW_SHOTS[id].cycleMs * BOW_SHOTS[id].count / 1000 :
      id==='whirlwind'?1.5:id==='backstep'?.4:id==='shieldBash'?.52:
      id==='arrowRain'?.85:id==='bastion' || id==='pledge'?1.15:.63;
  }
  restore(): void {
    if (this.applied) for(const j of this.joints) j.node.quaternion.copy(j.original);
    this.applied=false;
  }

  // 在角色坐标内指定手腕位置和肘部弯曲面，按原动画旋转作最小增量，保留手腕扭转。
  private reach(arm: Object3D[], x: number,y: number,z: number, side: number, lift: number, weight: number): void {
    const [upper,lower,hand]=arm;
    upper.getWorldPosition(this.shoulder);
    lower.getWorldPosition(this.elbow);
    hand.getWorldPosition(this.end);
    const a=this.elbow.distanceTo(this.shoulder), b=this.end.distanceTo(this.elbow);
    this.aim.set(x,y,z).applyQuaternion(this.facing);
    const d=MathUtils.clamp(this.aim.length()*(a+b), Math.abs(a-b)+.001, (a+b)*.994);
    this.aim.normalize();
    const proj=(a*a+d*d-b*b)/(2*d);
    this.pole.set(side,lift,-.25).applyQuaternion(this.facing);
    this.pole.addScaledVector(this.aim,-this.pole.dot(this.aim)).normalize();
    this.pole.multiplyScalar(Math.sqrt(Math.max(0,a*a-proj*proj))).addScaledVector(this.aim,proj);
    this.elbow.sub(this.shoulder);
    this.rotate(upper,this.elbow,this.pole,weight);
    lower.getWorldPosition(this.elbow);
    hand.getWorldPosition(this.end).sub(this.elbow);
    this.aim.multiplyScalar(d).add(this.shoulder).sub(this.elbow);
    this.rotate(lower,this.end,this.aim,weight);
  }
  private rotate(joint:Object3D, original:Vector3, target:Vector3, weight:number):void {
    joint.parent!.getWorldQuaternion(this.q).invert();
    original.normalize().applyQuaternion(this.q);
    target.normalize().applyQuaternion(this.q);
    this.q.setFromUnitVectors(original,target).multiply(joint.quaternion);
    joint.quaternion.slerp(this.q,weight);
  }
  apply(dt:number, root:Object3D, bow?:Object3D, shotElapsedMs?:number):void {
    if (this.joints.length!==7) return;
    this.elapsed=shotElapsedMs === undefined ? this.elapsed + dt : Math.max(0,shotElapsedMs)/1000;
    const t=Math.min(1,this.elapsed/Math.max(.001,this.length));
    if (!bow && t>=1) return;
    for(const j of this.joints) j.original.copy(j.node.quaternion);
    this.applied=true;
    root.getWorldQuaternion(this.facing);
    const kind=this.action;
    if (bow) {
      // 预备、抬弓、拉满、松弦、回收，连射时保持抬弓。
      const shot=isBowShot(kind) ? BOW_SHOTS[kind] : undefined;
      const phase=shot && t<1 ? (t*shot.count)%1 : t;
      const release=shot ? shot.releaseMs/shot.cycleMs : .55;
      const draw=ease(phase/(shot ? release*.96 : .53))*(1-ease((phase-release)/.21));
      const retreat=kind==='backstep' ? pulse(t,.38) : 0;
      const raised=shot ? release*.6/shot.count : .27;
      const lower=kind==='flurry' ? .84 : .74;
      const lift=kind==='backstep' ? 0 : ease(t/raised)*(1-ease((t-lower)/(1-lower)));
      const rise=kind==='arrowRain'?.38*lift:0;
      this.spine.rotateY(-.32*lift+.19*retreat);
      this.spine.rotateX(-.22*retreat);
      if (retreat) this.reach(this.right,-.64,-.16,.29,-1,.03,retreat);
      this.reach(this.left,.34-.53*lift-.48*retreat,-.72+.74*lift+rise+.47*retreat,.23+.72*lift+.49*retreat,1,-1,1);
      if (lift>0) this.reach(this.right,.21,-.33+.39*lift,.71-.64*draw+rise*.36,-1,.32, lift);
      // 弓体以左手握点为轴。背跃横收，瞄准时竖直。
      bow.parent!.getWorldQuaternion(this.q).invert();
      bow.quaternion.copy(this.q).multiply(this.facing);
      bow.rotateY(Math.PI/2);
      bow.rotateX(-.9*(1-lift)+.09*lift-.55*retreat);
      bow.rotateZ(rise);
    } else if (kind==='whirlwind') {
      this.spine.rotateY(Math.sin(t*6*Math.PI)*.52);
      this.spine.rotateX(.16*pulse(t,.3));
    } else {
      const bash=kind==='shieldBash', strike=pulse(t,bash?.42:.56);
      const raised=kind==='bastion'||kind==='pledge'||kind==='taunt';
      this.spine.rotateX((bash?.21:-.1)*strike);
      this.spine.rotateY(-.21*strike);
      this.reach(this.left,-.24,raised?.43:0,bash?.96:.61,1,-.6,strike);
      if (raised || kind==='holyShock') this.reach(this.right,-.18,.8,.33,-1,-.3,strike);
    }
  }
}
