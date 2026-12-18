import * as THREE from 'three';

const palette = {
  wood: [0x99734a, 0xe7ad63, 0xfbd092],
  normal: [0x82513a, 0xd09159, 0xffb34d],
  rich: [0xb16235, 0x57b790, 0xffde8b],
  refined: [0x728393, 0xadd7ee, 0xbff7ff],
  core: [0x6571a9, 0xbad8fa, 0xfbeaff],
};
export type Surface = keyof typeof palette;
type Point = { x:number; y:number; z:number };
const capacity = 144;

/** 共享一个粒子批次。碎片、火星和石粉从同一个接触点飞散，按绝对时间清理。 */
export class HarvestFx {
  private readonly geometry = new THREE.BufferGeometry();
  private readonly position = new THREE.BufferAttribute(new Float32Array(capacity*3),3);
  private readonly tint = new THREE.BufferAttribute(new Float32Array(capacity*3),3);
  private readonly style = new THREE.BufferAttribute(new Float32Array(capacity*3),3);
  private readonly material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    vertexShader: `
      attribute vec3 tint, style;
      varying vec3 vColor, vStyle;
      void main() {
        vColor = tint; vStyle = style;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
        gl_PointSize = clamp(740. * style.x / max(1.,gl_Position.w),1.,32.);
      }`,
    fragmentShader: `
      varying vec3 vColor, vStyle;
      void main() {
        vec2 p = gl_PointCoord - vec2(.5);
        float a = vStyle.y;
        if (vStyle.z > 1.5) a *= 1. - smoothstep(.04,.5,length(p));
        else if (vStyle.z > .5) a *= 1. - smoothstep(.18,.50,abs(p.x)*1.5 + abs(p.y));
        else if (abs(p.x+p.y*.65)>.39 || abs(p.y-p.x*.2)>.32) discard;
        gl_FragColor = vec4(vColor,a);
        #include <colorspace_fragment>
      }`,
  });
  readonly points = new THREE.Points(this.geometry,this.material);
  private next = 0;
  private readonly pool = Array.from({length:capacity}, () => ({
    origin:new THREE.Vector3(), velocity:new THREE.Vector3(), color:new THREE.Color(),
    start:-Infinity, life:0, kind:0, size:0,
  }));
  constructor(scene: THREE.Object3D) {
    this.geometry.setAttribute('position',this.position.setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('tint',this.tint.setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('style',this.style.setUsage(THREE.DynamicDrawUsage));
    this.points.visible = this.points.frustumCulled = false;
    scene.add(this.points);
  }
  hit(at:Point, surface:Surface, now:number, reduced:boolean, finish = false) {
    const count = (reduced ? 6 : 18) * (finish ? 2 : 1);
    for (let i=0;i<count;i++) {
      const part = this.pool[this.next++ % capacity];
      const dust = i%5===4, spark = surface!=='wood' && !dust && i%2===0;
      part.origin.set(at.x,at.y+.015,at.z);
      const theta = i * 2.39996 + now*.01, speed = (.6 + Math.random()*1.4) * (dust ? .32 : 1);
      part.velocity.set(Math.sin(theta)*speed, dust ? .52 : .46+Math.random()*2.25, Math.cos(theta)*speed);
      part.color.setHex(palette[surface][dust ? 0 : spark || (surface==='wood' && i%2===0) ? 2 : 1]);
      part.start = now;
      part.life = dust ? .72 : spark ? .28 : .68;
      part.kind = dust ? 2 : spark ? 1 : 0;
      part.size = dust ? .17 : spark ? .095 : .045 + Math.random()*.07;
    }
    this.points.visible = true;
  }
  update(now:number, reduced=false) {
    if (!this.points.visible) return;
    let count = 0;
    for (const p of this.pool) {
      const t = Math.max(0,(now-p.start)*.001);
      if (t >= p.life) continue;
      const dust = p.kind===2;
      const h = p.origin.y + p.velocity.y*t - (dust ? .32 : 4.9)*t*t;
      if (h<.015) continue;
      const f = t/p.life;
      this.position.setXYZ(count, p.origin.x+p.velocity.x*t, h, p.origin.z+p.velocity.z*t);
      this.tint.setXYZ(count,p.color.r,p.color.g,p.color.b);
      this.style.setXYZ(count,p.size * (dust ? 1+f : 1-.5*f), (dust ? .38 : 1)*(1-f*f), p.kind);
      if (++count === (reduced ? 36 : capacity)) break;
    }
    this.geometry.setDrawRange(0,count);
    this.points.visible = count>0;
    this.position.needsUpdate = this.tint.needsUpdate = this.style.needsUpdate = true;
  }
  dispose() {
    this.points.removeFromParent();
    this.material.dispose();
    this.geometry.dispose();
  }
}
