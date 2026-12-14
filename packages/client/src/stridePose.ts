// 游戏侧由 tools/models/build.mjs 从素材库同步。请在 renrenmmo-3dview/src/lib 修改。
import { Quaternion, Vector3, type Object3D } from 'three';

/** 绕脊柱起点旋转骨盆和双腿，抵消上身旋转，保留原动画的手部与装备位置。 */
export class StridePose {
  private readonly pelvis: Object3D;
  private readonly spine: Object3D;
  private readonly up = new Vector3(0, 1, 0);
  private readonly position = new Vector3();
  private readonly hips = new Quaternion();
  private readonly chest = new Quaternion();
  private readonly model: Object3D;
  private readonly arm?: Object3D;
  private readonly shoulder = new Quaternion();
  private armRaised = false;
  private readonly offset = new Vector3();
  private readonly rotation = new Quaternion();
  private applied = false;

  private constructor(model: Object3D, pelvis: Object3D, spine: Object3D) {
    this.model = model;
    this.arm = spine.getObjectByName('upperarm_r');
    this.pelvis = pelvis;
    this.spine = spine;
    // 原始骨架和游戏导出骨架的根节点朝向可能不同。
    this.up.applyQuaternion(pelvis.parent!.getWorldQuaternion(this.rotation).invert());
  }

  static fromModel(model: Object3D): StridePose | null {
    const pelvis = model.getObjectByName('pelvis');
    const spine = pelvis?.getObjectByName('spine_01');
    return pelvis?.parent && spine?.parent === pelvis ? new StridePose(model, pelvis, spine) : null;
  }

  restore(): void {
    if (!this.applied) return;
    this.pelvis.position.copy(this.position);
    this.pelvis.quaternion.copy(this.hips);
    this.spine.quaternion.copy(this.chest);
    if (this.armRaised) this.arm!.quaternion.copy(this.shoulder);
    this.armRaised = false;
    this.applied = false;
  }

  apply(angle: number, singleCarry = 0): void {
    this.restore();
    if (Math.abs(angle) < .0001) return;
    const { pelvis, spine, rotation, offset } = this;
    this.position.copy(pelvis.position);
    this.hips.copy(pelvis.quaternion);
    this.chest.copy(spine.quaternion);
    this.applied = true;
    rotation.setFromAxisAngle(this.up, angle);
    offset.copy(spine.position).multiply(pelvis.scale).applyQuaternion(this.hips);
    pelvis.position.add(offset).sub(offset.applyQuaternion(rotation));
    pelvis.quaternion.premultiply(rotation);
    spine.quaternion.premultiply(rotation.copy(pelvis.quaternion).invert().multiply(this.hips));
    // 单手携行时让开抬起的膝盖。手型、肘弯和握点跟随原片段，双手和攻击不抬臂。
    const arm = this.arm;
    if (singleCarry > 0 && arm?.parent) {
      this.armRaised = true;
      this.shoulder.copy(arm.quaternion);
      const tilt = -Math.min(1, Math.abs(angle) / (Math.PI / 4)) * (14 * Math.PI / 180) * singleCarry;
      offset.set(0, 0, 1).applyQuaternion(this.model.getWorldQuaternion(rotation));
      offset.applyQuaternion(arm.parent.getWorldQuaternion(rotation).invert());
      arm.quaternion.premultiply(rotation.setFromAxisAngle(offset, tilt));
    }
  }
}
