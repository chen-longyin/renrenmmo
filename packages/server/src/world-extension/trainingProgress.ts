import { isDeepStrictEqual } from 'node:util';

export interface Progress { readonly version: number; readonly seq: number; readonly data: unknown }

/** Stateless example policy. Never receives an inventory, database handle, entity or socket. */
export function trainingStep(saved: Progress | undefined, event?: 'first-hit') {
  const done = saved ? complete(saved) : false;
  return {
    version: 1,
    data: { firstHit: done || event === 'first-hit' },
    reward: event === 'first-hit' && !done ? 'training-supply' : undefined,
  } as const;
}

function complete({ version, data }: Progress): boolean {
  for (const done of [false, true]) {
    if (version === 1 && isDeepStrictEqual(data, { firstHit: done })) return done;
    if (version === 0 && isDeepStrictEqual(data, { hits: Number(done) })) return done;
  }
  throw new Error('Unsupported training save');
}
