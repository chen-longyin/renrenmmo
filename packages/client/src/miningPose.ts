import { MathUtils, Matrix4, Object3D, Quaternion, Vector3 } from 'three';

const v = (x=0,y=0,z=0) => new Vector3(x,y,z);
const smooth = (x:number) => MathUtils.smoothstep(x,0,1);
const pos = (joint:Object3D) => joint.getWorldPosition(v());
const rot = (joint:Object3D) => joint.getWorldQuaternion(new Quaternion());

// 两把镐的刃尖都在正 X 的极点。坐标来自成品 GLB，在游戏测试中与真实顶点比对。
export const PICK_TIP = new Vector3(.403,.484,0);
export const AXE_TIP = new Vector3(.294,.522,0);
export const STRIKE_TIME = .82;
export type Contact = { x:number; y:number; z:number; chop?:boolean };

/** 跳帧时只响最近的一击。重连或重进视野以当前节拍为初值。 */
export function strikeNumber(seconds:number) {
  return Math.max(0,Math.floor(seconds+1-STRIKE_TIME+1e-6));
}

/** 每秒一次提镐、落镐、触地回弹。按肩宽和臂长适配六种身体，双腕对准同一根镐柄。 */
export class MiningSwing {
  private readonly spine: Object3D;
  private readonly arms: Object3D[][];
  private readonly joints: {bone: Object3D; q: Quaternion}[];
  private applied = false;
  constructor(model: Object3D) {
    this.spine = model.getObjectByName('spine_02')!;
    this.arms = ['l','r'].map(side => ['upperarm','lowerarm','hand'].map(id => model.getObjectByName(id+'_'+side)!));
    this.joints = [this.spine,...this.arms.flat()].filter(Boolean).map(bone => ({bone,q:new Quaternion()}));
  }
  restore() {
    if (this.applied) for (const {bone,q} of this.joints) bone.quaternion.copy(q);
    this.applied = false;
  }
  private aim(bone:Object3D, from:Vector3, to:Vector3) {
    const parent = rot(bone.parent!).invert();
    const delta = new Quaternion().setFromUnitVectors(from.applyQuaternion(parent).normalize(),to.applyQuaternion(parent).normalize());
    bone.quaternion.premultiply(delta);
  }
  private grip(arm:Object3D[], wrist:Vector3, palm:Quaternion, pole:Vector3) {
    const [upper,lower,hand] = arm;
    const shoulder = pos(upper), elbow = pos(lower);
    const a = shoulder.distanceTo(elbow), b = elbow.distanceTo(pos(hand));
    const target = wrist.sub(shoulder);
    const d = MathUtils.clamp(target.length(),Math.abs(a-b)+.001,(a+b)*.998);
    const axis = target.normalize();
    const along = (a*a-b*b+d*d)/(2*d);
    const bend = pole.addScaledVector(axis,-pole.dot(axis)).normalize().multiplyScalar(Math.sqrt(Math.max(0,a*a-along*along)));
    this.aim(upper,elbow.sub(shoulder),bend.addScaledVector(axis,along));
    const pivot = pos(lower);
    this.aim(lower,pos(hand).sub(pivot),axis.multiplyScalar(d).add(shoulder).sub(pivot));
    hand.quaternion.copy(rot(lower).invert().multiply(palm));
  }
  apply(root:Object3D, tool:Object3D, seconds:number, contact?: Contact, axe=false) {
    if (this.joints.length !== 7) return;
    for (const {bone,q} of this.joints) q.copy(bone.quaternion);
    this.applied = true;
    const t = Math.max(0, seconds) % 1;
    const lift = t < .54 ? .08+.92*smooth(t/.54)
      : t < STRIKE_TIME ? 1-smooth((t-.54)/(STRIKE_TIME-.54))
      : .08*smooth((t-STRIKE_TIME)/(1-STRIKE_TIME));
    const bounce = .126*Math.sin(Math.PI*smooth((t-STRIKE_TIME)/(1-STRIKE_TIME)));
    // 对准树干时由右肩斜劈，斧刃朝内。砧上劈柴与采矿仍自上而下。
    const chop = axe && contact?.chop;
    const tilt = (chop ? 1.06-1.28*lift : axe ? 1.46-1.74*lift : 1.305-1.585*lift) - bounce;
    this.spine.rotateX(chop ? .26-.32*lift : .55-.68*lift);
    this.spine.rotateY(chop ? .36-.52*lift : -.13+.26*lift);
    const facing = rot(root);
    const [upper, lower, hand] = this.arms[0];
    const shoulder = pos(upper), elbow = pos(lower);
    const length = shoulder.distanceTo(elbow) + elbow.distanceTo(pos(hand));
    const center = shoulder.lerp(pos(this.arms[1][0]),.5)
      .add(v(-.06*lift,-.37+.91*lift,.44+.11*lift).multiplyScalar(length).applyQuaternion(facing));
    const plane = chop ? facing.clone().multiply(new Quaternion().setFromAxisAngle(v(0,0,1),1.35-1.05*lift)) : facing;
    const shaft = v(-.03,Math.cos(tilt),Math.sin(tilt)).normalize().applyQuaternion(plane);
    const edge = v(0,-Math.sin(tilt),Math.cos(tilt)).applyQuaternion(plane);
    const normal = edge.clone().cross(shaft).normalize();
    // 斧刃比矿镐短，握姿保留两腕的弯曲余量，避免最远站位时肘关节伸直离柄。
    const scale = Math.max(1.02,length / .51) * (axe ? 1.04 : 1);
    const orientation = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(edge,shaft,normal));
    // 两腕与刃尖共用一根柄的刚体变换。接近接触帧时才修正落点，保留举镐弧线。
    if (contact) {
      const tip = (axe ? AXE_TIP : PICK_TIP).clone().applyQuaternion(orientation).multiplyScalar(scale)
        .addScaledVector(shaft,.12*scale);
      const correction = v(contact.x,contact.y,contact.z).sub(tip).sub(center);
      const weight = smooth((t-.57)/(STRIKE_TIME-.57)) * (1-smooth((t-STRIKE_TIME)/(1-STRIKE_TIME)));
      center.addScaledVector(correction,weight);
    }
    tool.position.copy(root.worldToLocal(center.clone().addScaledVector(shaft,.12*scale)));
    tool.quaternion.copy(facing.clone().invert().multiply(orientation));
    tool.scale.setScalar(scale / root.getWorldScale(v()).y);
    for (let i=0;i<2;i++) {
      const side = i===0 ? 1 : -1;
      const grip = center.clone().addScaledVector(shaft,-side*.125*scale);
      const across = normal.clone();
      const palm = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(across,edge,shaft));
      const socket = this.arms[i][2].getObjectByName(i === 0 ? 'Shield_L' : 'Weapon_R');
      const offset = socket ? socket.position.clone().multiply(this.arms[i][2].getWorldScale(v())) :
        v(.034*side,.109,0).multiplyScalar(scale);
      offset.applyQuaternion(palm);
      this.grip(this.arms[i],grip.sub(offset),palm,v(side,-.55,-.32).applyQuaternion(facing));
    }
  }
}
