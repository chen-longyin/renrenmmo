import * as THREE from 'three';
import { PICK_TIP } from './miningPose.ts';

type Site = { x:number; z:number; at:{x:number; z:number}; treeHeight?:number };
const blockHeight=.36;
const cutHeight=1.06;
const cutRadius=.255;
const splitReach=.875;
const fallMs=1230;

/** 树木朝向既有的可走落脚格，木墩在火塘侧面。斧刃与真实木段的表面相切。 */
export function woodContact(site:Site) {
  const dx=site.at.x-site.x,dz=site.at.z-site.z;
  if (!site.treeHeight) return {x:site.at.x,y:blockHeight+.5,z:site.at.z-splitReach};
  const scale=cutRadius/(Math.hypot(dx,dz)||1);
  return {x:site.x+dx*scale, y:cutHeight, z:site.z+dz*scale, chop:true};
}

function wood(log:THREE.Object3D, radius:number, height:number) {
  const part=log.clone();
  part.scale.set(radius/.105,height/.5,radius/.105);
  part.traverse(c=>{ if (c instanceof THREE.Mesh) c.castShadow=c.receiveShadow=true; });
  return part;
}

/** 以树根最低一圈的中心对齐操作点。拉长原树皮的首段，让低枝避开斧头。
 * 只复制树干几何，保留各树种自身的 UV、树皮、枝叶和总高度，树桩在砍倒时才露出。 */
function fitTrunk(crown:THREE.Object3D, height:number, yaw:number) {
  crown.updateMatrixWorld(true);
  const meshes:THREE.Mesh[]=[];
  crown.traverse(o=>{ if (o instanceof THREE.Mesh) meshes.push(o); });
  const trunk=meshes.find(mesh=>[mesh.material].flat().some(m=>/bark|trunk/i.test(m.name)));
  if (!trunk) {
    if (meshes.length) throw Error('林场模型缺少树皮');
    return;
  }
  const geometry=trunk.geometry.clone();
  const pos=geometry.getAttribute('position');
  const points=new Float32Array(pos.count*3);
  const root=new THREE.Box3(), next=new THREE.Box3(), p=new THREE.Vector3();
  let ring=Infinity;
  for (let i=0;i<pos.count;i++) {
    p.fromBufferAttribute(pos,i).applyMatrix4(trunk.matrixWorld);
    p.toArray(points,i*3);
    if (p.y<.005) root.expandByPoint(p);
    else ring=Math.min(ring,p.y);
  }
  for (let i=0;i<pos.count;i++) {
    p.fromArray(points,i*3);
    if (p.y>=.005 && p.y<ring+.005) next.expandByPoint(p);
  }
  if (root.isEmpty() || next.isEmpty()) throw Error('树干缺少根部或第二圈顶点');
  const center=root.getCenter(new THREE.Vector3());
  const upper=next.getCenter(new THREE.Vector3());
  const shoulder=1.34;
  const flare=.08;
  const radius=cutRadius-flare*(shoulder-cutHeight)/cutHeight;
  const width=next.getSize(new THREE.Vector3());
  const natural=(width.x+width.z)*.25*height;
  const lift=(shoulder-blockHeight-ring*height)/(1-ring);
  const inverse=trunk.matrixWorld.clone().invert();
  for (let i=0;i<pos.count;i++) {
    p.fromArray(points,i*3);
    const bottom=p.y<.005;
    const x=p.x-(bottom ? center : upper).x, z=p.z-(bottom ? center : upper).z;
    const r=Math.hypot(x,z);
    if (bottom || p.y<ring+.005) {
      const size=(bottom ? cutRadius+flare : radius)/Math.max(.0001,r*height);
      p.set(center.x+x*size,bottom ? -(blockHeight+lift)/(height-lift) : ring,center.z+z*size);
    } else if (p.y<.48) {
      // 白桦树干较细，顺着主干渐细到半高处。远离主干的枝梢保留原有位置。
      const distance=THREE.MathUtils.smoothstep(r,.055,.12);
      const taper=(1-THREE.MathUtils.smoothstep(p.y,ring,.48))*(1-distance);
      const gain=(radius-natural)*taper/Math.max(.01,natural,r*height);
      p.x+=(center.x-upper.x)*taper+x*gain;
      p.z+=(center.z-upper.z)*taper+z*gain;
    }
    p.applyMatrix4(inverse).toArray(points,i*3);
  }
  geometry.setAttribute('position',new THREE.BufferAttribute(points,3));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  trunk.geometry=geometry;
  crown.scale.set(height,height-lift,height);
  crown.rotation.y=yaw;
  crown.position.set(-center.x*height,lift,-center.z*height).applyQuaternion(crown.quaternion);
  return geometry;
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
  const bark=fitTrunk(crown,height,yaw);
  base.visible=false;
  pivot.add(crown);
  let impact=-Infinity, fall=-Infinity;
  return {
    root,point,pivot,
    dispose() { bark?.dispose(); },
    hit(now:number) { impact=now; },
    fell(now:number) { fall=now; },
    update(now:number, harvested:boolean, reduced=false) {
      if (!harvested) fall=-Infinity;
      const t=Math.max(0,(now-fall)/fallMs);
      base.visible=harvested;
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
    // 六段原木共用材质和几何。按整堆裁剪，同时保留每段树皮与切口的原始变换。
    const part=wood(log,.155,length);
    part.rotation.z=Math.PI/2;
    const batches = new Map<THREE.Mesh,THREE.InstancedMesh>();
    part.traverse(child => {
      if (!(child instanceof THREE.Mesh)) return;
      const batch = new THREE.InstancedMesh(child.geometry, child.material, 6);
      batch.castShadow = batch.receiveShadow = true;
      batches.set(child,batch);
      row.add(batch);
    });
    let index=0;
    for (let tier=0;tier<=2;tier++) for (let j=0;j<3-tier;j++) {
      part.scale.y=(length+.07*Math.sin(tier+j))/.5;
      part.position.set(length/2,.155+tier*.265,(j-1+tier*.5)*.316);
      part.updateMatrixWorld(true);
      for (const [child,batch] of batches) batch.setMatrixAt(index,child.matrixWorld);
      index++;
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
