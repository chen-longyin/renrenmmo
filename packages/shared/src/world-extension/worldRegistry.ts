// 注册表只描述可序列化的世界身份。模块路径由可信部署侧提供。
import { MAP_LAYOUT_VERSION } from '../constants';

/** 清单只描述受信任部署提供的公开数据，不能指定可执行模块、数据库或服务器地址。 */
export interface WorldManifest {
  readonly id: string;
  readonly instance: string;
  readonly label: string;
  readonly version: string;
  readonly sdk: { readonly major: number; readonly minMinor: number };
  readonly seed: number;
  readonly revision: string;
  readonly digest: string;
  readonly required: readonly string[];
  readonly optional: readonly string[];
}

export interface WorldSelection {
  readonly manifest: WorldManifest;
  /** 旧河谷不增加消息字段，也不改变 API 路由。 */
  readonly binding?: string;
  readonly snapshot?: 4;
}

const identifier = /^[a-z][a-z0-9-]{0,31}$/;
const capabilities = new Set(['valley', 'wide', 'space', 'encounters', 'blade-v1', 'first-hit-v1', 'geometry-v1']);
const fields = ['id', 'instance', 'label', 'version', 'sdk', 'seed', 'revision', 'digest', 'required', 'optional'];

function validId(value: unknown): value is string {
  return typeof value === 'string' && identifier.test(value);
}

function validate(value: unknown): WorldManifest {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(k => !fields.includes(k))) throw new Error('世界清单字段无效');
  const m = value as WorldManifest;
  if (!validId(m.id) || m.id === 'default' || !validId(m.instance) ||
      typeof m.label !== 'string' || !m.label.trim() || m.label.length > 48 ||
      typeof m.version !== 'string' || !/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(m.version) ||
      !Number.isInteger(m.seed) || m.seed < 1 || m.seed > 0xffffffff ||
      typeof m.revision !== 'string' || !/^[a-z0-9-]{1,32}$/.test(m.revision) ||
      typeof m.digest !== 'string' || !/^[a-f0-9]{64}$/.test(m.digest)) throw new Error('无效的世界清单');
  if (!m.sdk || m.sdk.major !== 1 || m.sdk.minMinor !== 0 ||
      Object.keys(m.sdk).length !== 2) throw new Error('世界 SDK 版本不符');
  for (const list of [m.required, m.optional]) {
    if (!Array.isArray(list) || list.length > 16 || !list.every(validId)) throw new Error('无效的世界能力');
  }
  const all = [...m.required, ...m.optional];
  if (new Set(all).size !== all.length || m.required.includes('valley') === m.required.includes('space') ||
      (m.required.includes('geometry-v1') && !m.required.includes('space')) ||
      (m.required.includes('first-hit-v1') && !m.required.includes('encounters')) ||
      (m.required.includes('blade-v1') && !m.required.includes('space')) ||
      (m.required.includes('encounters') && !m.required.includes('space')) ||
      (m.required.includes('space') && !m.required.includes('wide')) ||
      m.required.some(k => !capabilities.has(k))) throw new Error('世界需要未知或重复的能力');
  return Object.freeze({ ...m, sdk: Object.freeze({ ...m.sdk }),
    required: Object.freeze([...m.required]), optional: Object.freeze([...m.optional]) });
}

/** 只实例化明确选择的世界。种子相同、名称相同都不能作为世界身份。 */
export function selectWorld(json?: string, id?: string, defaultSeed = 20261127): WorldSelection {
  if (json === undefined && id === undefined) {
    return { manifest: { id: 'default', instance: 'default', label: '河谷', version: '1.0.0',
      seed: defaultSeed, revision: String(MAP_LAYOUT_VERSION), digest: 'builtin', sdk: { major: 1, minMinor: 0 },
      required: ['valley'], optional: [] } };
  }
  if (!json || json.length > 65536 || !id) throw new Error('必须同时配置世界目录与目标世界');
  return registerWorlds(json, entry => entry).open(id);
}

/**
 * 前端、服务端可以给同一份目录注册各自的本地工厂。
 * 只返回已校验的数据与显式选择的资源，不从清单加载代码。
 */
export function registerWorlds<T>(json: string, open: (world: WorldSelection) => T) {
  if (!json || json.length > 65536) throw new Error('世界目录为空或过大');
  const entries: unknown = JSON.parse(json);
  if (!Array.isArray(entries) || !entries.length || entries.length > 64) throw new Error('世界目录为空或过大');
  const catalog = new Map<string, WorldSelection>();
  for (const raw of entries) {
    const m = validate(raw);
    if (catalog.has(m.id)) throw new Error('重复的世界 ID');
    const snapshot = m.required.includes('wide') ? 4 as const : undefined;
    const binding = [ 'v1', m.id, m.instance, m.version, m.seed, m.revision, m.digest, MAP_LAYOUT_VERSION,
      ...(snapshot ? ['i32'] : []) ].join('.');
    catalog.set(m.id, Object.freeze({ manifest: m, binding, snapshot }));
  }
  return Object.freeze({
    entries: Object.freeze([...catalog.values()]),
    open(id: string) {
      const entry = catalog.get(id);
      if (!entry) throw new Error('目标世界未注册');
      return open(entry);
    },
  });
}

export function worldApi(api: string, binding?: string): string {
  return binding ? api + '/worlds/' + binding : api;
}

/** 每次进场独占一次加载，退出或重新进入时撤销旧回调。 */
export class WorldLifetime {
  private current?: { close: () => void };
  enter(close: () => void) {
    this.leave();
    const owner = this.current = { close };
    return () => this.current === owner;
  }
  leave(): void {
    const previous = this.current;
    this.current = undefined;
    previous?.close();
  }
}
