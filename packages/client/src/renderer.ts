import { WebGLRenderer } from 'three';
import { trackRendererMaterials } from './rendererMaterials';

export class WebGLContextError extends Error {
  constructor() {
    super('浏览器暂时无法创建 WebGL 2 画布。请关闭其他游戏标签页后重试，或用系统浏览器打开。');
  }
}

export function getGameContext(canvas: HTMLCanvasElement, alpha: boolean): WebGL2RenderingContext {
  const preferred: WebGLContextAttributes = { alpha, antialias: true, powerPreference: alpha ? 'default' : 'high-performance' };
  // 有些手机只接受默认 GPU 和不带多重采样的画布。直接取上下文，避免 Three.js 探测成功后仍抛错。
  for (const attributes of [preferred, { alpha, antialias: false, powerPreference: 'default' } as const]) {
    try {
      const context = canvas.getContext('webgl2', attributes) as WebGL2RenderingContext | null;
      if (context && !context.isContextLost()) return context;
    } catch {
      // 内嵌浏览器也可能用异常来拒绝这组属性。
    }
  }
  throw new WebGLContextError();
}

export function createGameRenderer(alpha: boolean): WebGLRenderer {
  const canvas = document.createElement('canvas');
  const context = getGameContext(canvas, alpha);
  try {
    const renderer = new WebGLRenderer({ canvas, context, alpha, antialias: context.getContextAttributes()?.antialias });
    trackRendererMaterials(renderer);
    return renderer;
  } catch (error) {
    context.getExtension('WEBGL_lose_context')?.loseContext();
    throw error;
  }
}
