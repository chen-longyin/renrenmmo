import { pathToFileURL } from 'node:url';
import { isAbsolute } from 'node:path';
import type { HttpDeps } from '../http';
import { bindGeometry, type Geometry, type Space } from '@mmo/shared';

interface GeometryModule {
  open(): Geometry;
  assets?(): NonNullable<HttpDeps['asset']>;
}

/** Deployment code only. Neither the manifest nor the client can select a module path. */
export async function loadGeometry(space: Space): Promise<GeometryModule> {
  const module = process.env.MMO_GEOMETRY_MODULE;
  if (!space.geometry || !module || !isAbsolute(module)) throw new Error('Missing trusted geometry module');
  const provider: GeometryModule = await import(pathToFileURL(module).href);
  bindGeometry(space, provider.open());
  return provider;
}
