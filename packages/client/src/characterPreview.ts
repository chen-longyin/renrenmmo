import * as THREE from 'three';
import type { Appearance, Equipment } from '@mmo/shared';
import { EntityView } from './entities';
import type { CharacterAssets } from './entities';
import type { ItemAssets } from './drops';
import { PreviewStudio } from './previewStudio';
import { createGameRenderer } from './renderer';
import { uiIcon } from './ui';

/** 选角和装备窗口共用地图上的人物渲染。关闭时释放绘图上下文，模型仍可从资源缓存取回。 */
export class CharacterPreview {
  readonly surface = document.createElement('div');
  private readonly status = document.createElement('span');
  private readonly stage = new THREE.Scene();
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(30, 1, 0.1, 20);
  private readonly resize = new ResizeObserver(() => this.fit());
  private renderer: THREE.WebGLRenderer | null = null;
  private studio: PreviewStudio | null = null;
  private view: EntityView | null = null;
  private viewName = '';
  private viewClass?: import('@mmo/shared').CharacterClass;
  private request = 0;
  private gear: Equipment = {};
  private yaw = -0.37;
  private last = 0;

  constructor() {
    this.surface.className = 'avatar-preview';
    this.status.className = 'avatar-preview-status';
    this.status.setAttribute('role', 'status');
    this.surface.append(this.status);
    for (const [label, icon, angle] of [
      ['向左旋转', 'rotate-left', -1],
      ['向右旋转', 'rotate-right', 1],
    ] as const) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'avatar-rotate';
      button.ariaLabel = label;
      // 手机系统字体可能缺少旋转箭头字形，统一使用矢量图标。
      button.append(uiIcon(icon));
      button.onclick = () => {
        this.yaw += (angle * Math.PI) / 6;
      };
      this.surface.append(button);
    }
    const base = new THREE.Group();
    for (const [top, bottom, height, y, color] of [
      [0.62, 0.7, 0.09, -0.07, 0x424641],
      [0.64, 0.65, 0.015, -0.022, 0xb38b51],
      [0.6, 0.63, 0.022, -0.009, 0x46544d],
    ]) {
      const disc = new THREE.Mesh(
        new THREE.CylinderGeometry(top, bottom, height, 48),
        new THREE.MeshStandardMaterial({ color, roughness: 0.65, metalness: 0.2 }),
      );
      disc.position.y = y;
      disc.receiveShadow = true;
      base.add(disc);
    }
    this.scene.add(this.stage, base);
  }

  show(name: string, appearance: Appearance, assets: CharacterAssets, items: ItemAssets, classId?: import('@mmo/shared').CharacterClass): void {
    if (!this.renderer) {
      try {
        const renderer = createGameRenderer(true);
        this.renderer = renderer;
        const canvas = renderer.domElement;
        canvas.setAttribute('aria-label', '角色造型预览，拖动旋转');
        this.bindRotation(canvas);
        this.surface.prepend(canvas);
        this.resize.observe(this.surface);
        this.fit();
        this.last = performance.now();
        renderer.setAnimationLoop(this.frame);
      } catch {
        this.hide();
        this.status.textContent = '当前浏览器无法显示人物预览';
        return;
      }
    }
    const request = ++this.request;
    const current = this.view?.characterAppearance;
    if (this.view && this.viewName === name && this.viewClass === classId && current?.model === appearance.model &&
      current.body === appearance.body && current.hair === appearance.hair) {
      this.view.setAppearance(appearance);
      this.status.textContent = '';
      return;
    }
    this.status.textContent = '正在加载造型…';
    void assets.load(appearance).then((outfit) => {
      if (!this.renderer || request !== this.request) return;
      if (!outfit) {
        this.status.textContent = '造型暂时无法加载';
        return;
      }
      this.view?.dispose();
      this.studio ??= new PreviewStudio(this.renderer, this.scene);
      this.viewName = name;
      this.viewClass = classId;
      this.view = new EntityView(
        { id: 0, kind: 'player', name, hp: 1, maxHp: 1, appearance, classId },
        true,
        assets,
        items,
        this.studio.reflections,
      );
      this.view.setEquipment(this.gear);
      this.stage.add(this.view.root);
      this.status.textContent = '';
    });
  }

  demonstrate(skill: import('@mmo/shared').SkillId): void {
    if (!this.view) return;
    if (skill === 'fireBolt' || skill === 'starfall') this.view.releaseSpell(skill, 0, 2);
    else this.view.performTechnique(skill, 0, 2);
  }

  setEquipment(gear: Equipment): void {
    this.gear = gear;
    this.view?.setEquipment(gear);
  }
  hide(): void {
    this.request++;
    this.resize.disconnect();
    this.view?.dispose();
    this.view = null;
    if (!this.renderer) return;
    this.renderer.setAnimationLoop(null);
    this.studio?.dispose();
    this.studio = null;
    this.renderer.domElement.remove();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer = null;
  }
  private fit(): void {
    const { clientWidth: w, clientHeight: h } = this.surface;
    if (!this.renderer || !w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.position.set(0, 1.35, Math.max(4.28, (this.surface.closest('#character-creation') ? 4.35 : 2.2) / this.camera.aspect));
    this.camera.lookAt(0, 0.92, 0);
    this.camera.updateProjectionMatrix();
  }
  private bindRotation(canvas: HTMLCanvasElement): void {
    let pressed: { id: number; x: number } | null = null;
    canvas.onpointerdown = (e) => {
      if (pressed || e.button !== 0) return;
      pressed = { id: e.pointerId, x: e.clientX };
      canvas.setPointerCapture(e.pointerId);
    };
    canvas.onpointermove = (e) => {
      if (pressed?.id !== e.pointerId) return;
      this.yaw += (e.clientX - pressed.x) * 0.018;
      pressed.x = e.clientX;
    };
    canvas.onlostpointercapture = () => {
      pressed = null;
    };
  }
  private readonly frame = (now: number) => {
    if (!this.surface.clientWidth || !this.surface.clientHeight) {
      this.last = now;
      return;
    }
    this.stage.rotation.y = this.yaw;
    this.view?.update(THREE.MathUtils.clamp((now - this.last) / 1000, 0, 0.06));
    this.last = now;
    this.studio?.update(this.stage, now);
    this.renderer?.render(this.scene, this.camera);
  };
}
