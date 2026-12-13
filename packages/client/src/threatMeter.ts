import type { ThreatOwn } from '@mmo/shared';

export interface ThreatMeter {
  percent: number;
  level: 'safe' | 'rising' | 'high' | 'critical';
  text: string;
}

/** 显示服务端给出的换人进度，向下取整避免未达到门槛就显示 100%。 */
export function threatMeter(own: ThreatOwn, targeted: boolean, taunted: boolean): ThreatMeter {
  const percent = Math.floor(own.danger * 100);
  if (taunted) return { percent, level: targeted ? 'critical' : 'safe',
    text: targeted ? '嘲讽中 · 攻击你' : '嘲讽中' };
  if (targeted) return { percent: 100, level: 'critical', text: '正在攻击你' };
  const level = percent >= 100 ? 'critical' : percent >= 90 ? 'high' : percent >= 70 ? 'rising' : 'safe';
  const label = { safe: '安全', rising: '上升', high: '接近换人', critical: own.warning ? '仇恨过高' : '达到门槛' }[level];
  return { percent, level, text: '仇恨 ' + percent + '% · ' + label };
}
