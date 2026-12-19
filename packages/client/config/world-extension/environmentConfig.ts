/** 构建时只选择随宿主审阅的实现，不接受脚本、URL、磁盘路径或渲染器参数。 */
export interface EnvironmentSpec {
  provider: 'shore';
  revision: 1;
  hour: number;
  daySeconds: number;
  foliage: boolean;
  ambience: boolean;
  finish: boolean;
}

export function configuredEnvironment(raw: string | undefined, spatial: boolean): EnvironmentSpec | null {
  if (raw === undefined) return null;
  if (!spatial) throw new Error('MMO_ENVIRONMENT requires MMO_SPACE');
  if (raw.length > 2048) throw new Error('MMO_ENVIRONMENT too long');
  const v = JSON.parse(raw);
  if (!v || v.provider !== 'shore' || v.revision !== 1 || Object.keys(v).length !== 7 ||
      !Number.isFinite(v.hour) || v.hour < 0 || v.hour >= 24 ||
      !Number.isInteger(v.daySeconds) || (v.daySeconds !== 0 && (v.daySeconds < 60 || v.daySeconds > 86400)) ||
      ![v.foliage, v.ambience, v.finish].every(x => typeof x === 'boolean')) {
    throw new Error('Invalid MMO_ENVIRONMENT');
  }
  return v;
}
