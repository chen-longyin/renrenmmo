import * as THREE from 'three';
import { PICK_TIP } from './miningPose.ts';

type Site = { x:number; z:number; at:{x:number; z:number}; treeHeight?:number };
const blockHeight=.36;
const splitReach=.875;
const fallMs=1230;

/** 树木朝向既有的可走落脚格，木墩在火塘侧面。斧刃与真实木段的表面相切。 */
export function woodContact(site:Site) {
  const dx=site.at.x-site.x,dz=site.at.z-site.z;
  const scale=.255/(Math.hypot(dx,dz)||1);
  return {x:site.treeHeight ? site.x+dx*scale : site.at.x,
    y:blockHeight+.5, z:site.treeHeight ? site.z+dz*scale : site.at.z-splitReach};
}

function wood(log:THREE.Object3D, radius:number, height:number) {
  const part=log.clone();
  part.scale.set(radius/.105,height/.5,radius/.105);
  part.traverse(c=>{ if (c instanceof THREE.Mesh) c.castShadow=c.receiveShadow=true; });
  return part;
}

/** 仅轮次增加时倒下。远处同步、首次加载和重新进场直接还原树桩。 */
export function timberTree(site:Site, normalized:THREE.Object3D, log:THREE.Object3D) {
  const root=new THREE.Group(), pivot=new THREE.Group(), crown=normalized.clone();
  const point=woodContact(site);
  const height=Math.max(2.5,(site.treeHeight??5)-blockHeight);
  const dx=site.x-site.at.x, dz=site.z-site.at.z;
  const axis=new THREE.Vector3(dz,0,-dx).normalize();
  const yaw=site.x*71+site.z*47;
  const base=wood(log,.292,blockHeight);
  root.add(base,pivot);
  pivot.position.y=blockHeight;
  const trunk=wood(log,.255,.74);
  crown.scale.setScalar(height);
  crown.rotation.y=yaw;
  pivot.add(trunk,crown);
  let impact=-Infinity, fall=-Infinity;
  return {
    root,point,pivot,
    hit(now:number) { impact=now; },
    fell(now:number) { fall=now; },
    update(now:number, harvested:boolean, reduced=false) {
      if (!harvested) fall=-Infinity;
      const t=Math.max(0,(now-fall)/fallMs);
      pivot.visible=!harvested || t<1.66;
      if (!pivot.visible) return;
      const elapsed=Math.max(0,(now-impact)*.001);
      const sway = reduced ? 0 : .006*Math.sin(now*.0013+yaw);
      const shake = elapsed<.6 ? .064*Math.sin(elapsed*29)*Math.exp(-elapsed*7) : 0;
      const angle = harvested ? (t<1 ? .04*t+1.49*t*t*t : 1.53-.075*Math.sin((t-1)*24)*Math.exp(-(t-1)*9)) : sway+shake;
      pivot.quaternion.setFromAxisAngle(axis,angle);
      pivot.position.y=blockHeight-(harvested ? THREE.MathUtils.smoothstep(t,1.06,1.66)*height*.54 : 0);
    },
  };
}

export function splittingBlock(site:Site, log:THREE.Object3D, bundle:THREE.Object3D) {
  const root=new THREE.Group(), block=wood(log,.36,blockHeight);
  const billet=wood(log,.124,.5);
  const point=woodContact(site);
  const splitOffset={x:point.x-site.x,z:point.z-site.z};
  block.position.set(splitOffset.x,0,splitOffset.z);
  billet.position.set(splitOffset.x,blockHeight,splitOffset.z);
  const sticks=bundle.clone();
  sticks.rotation.z=Math.PI/2;
  sticks.position.set(.135,.37,0);
  sticks.scale.setScalar(.54);
  const stack=bundle.clone();
  stack.rotation.z=-Math.PI/2;
  stack.position.set(-.38,.24,-.84);
  stack.scale.setScalar(1.8);
  root.add(block,billet,sticks,stack);
  let impact=-Infinity;
  return {
    root,point,
    hit(now:number) { impact=now; },
    update(now:number, lit:boolean) {
      const elapsed=Math.max(0,(now-impact)*.001);
      sticks.visible=lit;
      billet.rotation.x=elapsed<.42 ? .08*Math.sin(elapsed*38)*Math.exp(-elapsed*8) : 0;
    },
  };
}

/** 中央采场的支护木和废营的柴垛。每堆自成一组，工具摆在木段上，均无额外交互或碰撞。 */
export function isleSupplies(log:THREE.Object3D, bundle:THREE.Object3D, tool:THREE.Object3D) {
  const quarry=new THREE.Group(), camp=new THREE.Group();
  function pile(root:THREE.Group, x:number, z:number, yaw:number, length:number) {
    const row=new THREE.Group();
    row.position.set(x,0,z);
    row.rotation.y=yaw;
    for (let tier=0;tier<=2;tier++) for (let j=0;j<3-tier;j++) {
      const part=wood(log,.155,length+.07*Math.sin(tier+j));
      part.rotation.z=Math.PI/2;
      part.position.set(length/2,.155+tier*.265,(j-1+tier*.5)*.316);
      row.add(part);
    }
    root.add(row);
  }
  pile(quarry,5.44,77.38,-.33,2.63);
  pile(quarry,-6.48,78.36,.12,2.18);
  pile(camp,-6.68,104.73,-.44,2.08);
  const sticks=bundle.clone();
  sticks.scale.setScalar(1.56);
  sticks.rotation.z=Math.PI/2;
  sticks.position.set(-4.28,.25,106.28);
  camp.add(sticks);
  for (const [root,x,z,yaw] of [[camp,-5.64,105.18,.68],[quarry,4.32,77.55,-.73]] as const) {
    const post=wood(log,.39,.66);
    post.position.set(x,0,z);
    const pick=tool.clone();
    pick.scale.setScalar(1.12);
    pick.rotation.set(.09,yaw,-1.85,'YXZ');
    const tip=PICK_TIP.clone().applyQuaternion(pick.quaternion).multiplyScalar(1.12);
    pick.position.set(x-tip.x,.61-tip.y,z-tip.z);
    root.add(post,pick);
  }
  return {quarry,camp};
}
