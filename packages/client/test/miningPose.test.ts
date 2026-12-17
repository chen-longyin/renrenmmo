import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { AnimationMixer, Group, Texture, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MiningSwing } from '../src/miningPose';

const load = (file:string) => {
  const loader = new GLTFLoader().register(parser => {
    parser.loadTextureImage = async () => new Texture();
    return { name:'mining-rig' };
  });
  const body = readFileSync(new URL('../public/models/'+file+'.glb', import.meta.url));
  return loader.parseAsync(Uint8Array.from(body).buffer,'');
};
it.each(['male','female'].flatMap(sex=>['','_regular','_teen'].map(size=>sex+size)))(
  '采矿时两手握住镐柄，停止后恢复 %s 的肩肘和脊柱', async name => {
    const {scene,animations} = await load('characters-v2/human_'+name);
    const root = new Group(), tool = (await load('pickaxe_steel')).scene;
    root.add(scene,tool);
    root.position.set(212,0,366);
    root.rotation.y = 1.32;
    const mixer = new AnimationMixer(scene);
    mixer.clipAction(animations.find(a=>a.name==='Idle_Loop')!).play();
    const swing = new MiningSwing(scene);
    let error=0;
    const height:number[]=[];
    for(let i=0;i<=40;i++) {
      mixer.setTime(i/40);
      const hand = scene.getObjectByName('hand_r')!;
      const before = hand.getWorldPosition(new Vector3());
      swing.apply(root,tool,i/40);
      height.push(tool.localToWorld(new Vector3(0,.34,0)).y);
      for(const [index,joint] of ['Shield_L','Weapon_R'].entries()) {
        const grip=scene.getObjectByName(joint)!;
        const mounted=tool.worldToLocal(grip.getWorldPosition(new Vector3()));
        error=Math.max(error,mounted.distanceTo(new Vector3(0,index ? .005 : -.245,0)));
      }
      swing.restore();
      expect(hand.getWorldPosition(new Vector3()).distanceTo(before)).toBeLessThan(1e-6);
    }
    expect(error).toBeLessThan(.005);
    expect(Math.max(...height)-Math.min(...height)).toBeGreaterThan(.65);
  });
