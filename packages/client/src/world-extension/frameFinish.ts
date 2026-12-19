import * as THREE from 'three';

/** 宿主持有中间线性缓冲。最后一步才做色调映射与输出色彩转换，HUD 仍在外部。 */
export class FrameFinish {
  /** 画质降低或设备不支持浮点缓冲时立刻释放后处理目标。 */
  static present(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera,
    current?: FrameFinish, amount?: number): FrameFinish | undefined {
    if (amount && renderer.extensions.has('EXT_color_buffer_float')) {
      const finish = current ?? new FrameFinish();
      finish.draw(renderer, scene, camera, amount);
      return finish;
    }
    current?.dispose();
    renderer.render(scene, camera);
    return undefined;
  }

  private readonly target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
  private readonly size = new THREE.Vector2();
  private readonly triangle = new THREE.Mesh(
    new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([
      -1,-1,0, 3,-1,0, -1,3,0,
    ], 3)),
    new THREE.ShaderMaterial({
      depthWrite: false, depthTest: false,
      uniforms: { image: { value: this.target.texture }, strength: { value: 0 } },
      vertexShader: `
        varying vec2 st;
        void main() {
          st = position.xy * .5 + .5;
          gl_Position = vec4(position, 1.);
        }`,
      fragmentShader: `
        varying vec2 st;
        uniform sampler2D image;
        uniform float strength;
        void main() {
          vec2 v = st - .5;
          gl_FragColor = texture2D(image, st);
          gl_FragColor.rgb *= 1. - strength * smoothstep(.08, .56, dot(v, v));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }),
  );

  constructor() {
    this.triangle.frustumCulled = false;
  }

  draw(renderer: THREE.WebGLRenderer, world: THREE.Scene, camera: THREE.Camera, amount: number): void {
    const prior = renderer.getRenderTarget();
    if (prior) {
      renderer.render(world, camera);
      return;
    }
    const { x, y } = renderer.getDrawingBufferSize(this.size);
    this.target.setSize(Math.max(1, x), Math.max(1, y));
    try {
      renderer.setRenderTarget(this.target);
      renderer.render(world, camera);
    } finally {
      renderer.setRenderTarget(prior);
    }
    this.triangle.material.uniforms.strength.value = amount;
    renderer.render(this.triangle, camera);
  }

  dispose(): void {
    this.target.dispose();
    this.triangle.geometry.dispose();
    this.triangle.material.dispose();
  }
}
