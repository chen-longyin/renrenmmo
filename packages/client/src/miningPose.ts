import { MathUtils, Matrix4, Object3D, Quaternion, Vector3 } from 'three';

const v = (x=0,y=0,z=0) => new Vector3(x,y,z);
const smooth = (x:number) => MathUtils.smoothstep(x,0,1);
const pos = (joint:Object3D) => joint.getWorldPosition(v());
const rot = (joint:Object3D) => joint.getWorldQuaternion(new Quaternion());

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
  apply(root:Object3D, tool:Object3D, seconds:number) {
    if (this.joints.length !== 7) return;
    for (const {bone,q} of this.joints) q.copy(bone.quaternion);
    this.applied = true;
    const t = seconds % 1;
    const lift = smooth(t/.56) * (1-smooth((t-.56)/.30));
    const bounce = .055*Math.sin(Math.PI*smooth((t-.86)/.14));
    const tilt = 2.01 - 2.28*lift - bounce;
    this.spine.rotateX(.32-.45*lift);
    this.spine.rotateY(-.13+.26*lift);
    const facing = rot(root);
    const [upper, lower, hand] = this.arms[0];
    const shoulder = pos(upper), elbow = pos(lower);
    const length = shoulder.distanceTo(elbow) + elbow.distanceTo(pos(hand));
    const center = shoulder.lerp(pos(this.arms[1][0]),.5)
      .add(v(-.06*lift,-.37+.64*lift,.44+.11*lift).multiplyScalar(length).applyQuaternion(facing));
    const shaft = v(-.24,Math.cos(tilt),Math.sin(tilt)).normalize().applyQuaternion(facing);
    const edge = v(0,-Math.sin(tilt),Math.cos(tilt)).applyQuaternion(facing);
    const normal = edge.clone().cross(shaft).normalize();
    const scale = length / .51;
    const orientation = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(edge,shaft,normal));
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
