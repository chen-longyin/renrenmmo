import { loadGeometry } from './world-extension/geometry';
import { parentPort, workerData } from 'node:worker_threads';
import { Pathfinder } from '@mmo/shared';
import type { PathJob } from './compute';
import { SnapshotPlanner } from './snapshots';
import type { SyncInput } from './snapshots';

const port = parentPort!;
if (workerData.role === 'path') {
  if (workerData.map.space?.geometry) await loadGeometry(workerData.map.space);
  const finder = new Pathfinder(workerData.map);
  port.on('message', (jobs: PathJob[]) => port.postMessage(jobs.map(job => ({
    ...job, path: finder.findPath(job.from.x, job.from.z, job.to.x, job.to.z),
  }))));
} else {
  const planner = new SnapshotPlanner();
  port.on('message', (input: SyncInput) => {
    const batch = planner.build(input);
    port.postMessage(batch, [batch.bytes.buffer as ArrayBuffer, batch.ids.buffer as ArrayBuffer]);
  });
}
