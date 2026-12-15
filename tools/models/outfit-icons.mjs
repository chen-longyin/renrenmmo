import sharp from 'sharp';
import * as T from 'three';
const ICON_SIZE = 64;

const iconTextures = new Map();
async function texturePixels(texture) {
  if (!texture) return null;
  if (!iconTextures.has(texture)) iconTextures.set(texture,
    await sharp(texture.getImage()).ensureAlpha().raw().toBuffer({ resolveWithObject: true }));
  return iconTextures.get(texture);
}

function pixel(texture, uv) {
  if (!texture) return [1, 1, 1];
  const { data, info } = texture;
  const x = Math.min(info.width - 1, Math.floor(((uv[0] % 1 + 1) % 1) * info.width));
  const y = Math.min(info.height - 1, Math.floor(((uv[1] % 1 + 1) % 1) * info.height));
  const offset = (y * info.width + x) * info.channels;
  return [data[offset] / 255, data[offset + 1] / 255, data[offset + 2] / 255];
}

function descendants(node) {
  const out = [node];
  for (const child of node.listChildren()) out.push(...descendants(child));
  return out;
}

export async function outfitIcon(spec, documents, catalog) {
  const definition = catalog.armor[spec.material];
  const style = spec.slot === 'head' ? definition.headStyle : definition.style;
  const doc = documents.get(`male_${style}`);
  const names = (spec.slot === 'chest' ? definition.chestParts[spec.tier - 1] : [spec.slot]).map(part => `Outfit_${part}`);
  const triangles = [];
  const bounds = new T.Box2();
  const rotation = new T.Matrix4().makeRotationFromEuler(new T.Euler(0.08, 0.48, 0, 'YXZ'));
  const light = new T.Vector3(-0.4, 0.75, 0.65).normalize();
  const half = light.clone().add(new T.Vector3(0, 0, 1)).normalize();
  const highlight = new T.Color(0xfff4d8);
  for (const name of names) {
    const wrapper = doc.getRoot().listNodes().find((node) => node.getName() === name);
    if (!wrapper) throw new Error(`${style} 缺少图标部件 ${name}`);
    for (const node of descendants(wrapper)) {
      const mesh = node.getMesh();
      if (!mesh) continue;
      const world = new T.Matrix4().fromArray(node.getWorldMatrix());
      for (const primitive of mesh.listPrimitives()) {
        const position = primitive.getAttribute('POSITION');
        const indices = primitive.getIndices();
        const count = indices?.getCount() ?? position.getCount();
        const material = primitive.getMaterial();
        const skin = /^MI_Regular_(?:Male|Female)$/.test(material?.getName() ?? '');
        const baseTexture = await texturePixels(material?.getBaseColorTexture());
        const ormTexture = await texturePixels(material?.getMetallicRoughnessTexture());
        const uv = primitive.getAttribute('TEXCOORD_0');
        const factor = material?.getBaseColorFactor() ?? [1, 1, 1, 1];
        const tint = skin ? [1, 1, 1] : definition.tints[spec.tier - 1];
        const raw = [0, 0, 0];
        for (let i = 0; i + 2 < count; i += 3) {
          const vertexIndices = [0, 1, 2].map((offset) => indices ? indices.getScalar(i + offset) : i + offset);
          const vertices = vertexIndices.map((index) => {
            position.getElement(index, raw);
            return new T.Vector3(raw[0], raw[1], raw[2]).applyMatrix4(world).applyMatrix4(rotation);
          });
          const normal = vertices[1].clone().sub(vertices[0]).cross(vertices[2].clone().sub(vertices[0])).normalize();
          if (normal.z <= 0) continue;
          for (const vertex of vertices) bounds.expandByPoint(new T.Vector2(vertex.x, vertex.y));
          const centerUv = [0, 0];
          for (const index of vertexIndices) {
            if (uv) { const coords = uv.getElement(index, [0, 0]); centerUv[0] += coords[0] / 3; centerUv[1] += coords[1] / 3; }
          }
          const color = pixel(baseTexture, centerUv), orm = pixel(ormTexture, centerUv);
          const base = new T.Color().setRGB(...color, T.SRGBColorSpace)
            .multiply(new T.Color().setRGB(factor[0] * tint[0], factor[1] * tint[1], factor[2] * tint[2]));
          const roughness = (material?.getRoughnessFactor() ?? 1) * orm[1];
          const metalness = skin ? 0 : (material?.getMetallicFactor() ?? 1) * orm[2];
          const specular = Math.max(0, normal.dot(half)) ** (5 + (1 - roughness) * 28);
          const fill = base.clone()
            .multiplyScalar(0.5 + Math.max(0, normal.dot(light)) * 0.9)
            .lerp(highlight, specular * (0.05 + metalness * 0.8) * (1 - roughness))
            .getHexString(T.SRGBColorSpace);
          triangles.push({ vertices, fill, depth: vertices.reduce((sum, vertex) => sum + vertex.z, 0) });
        }
      }
    }
  }
  if (bounds.isEmpty() || !triangles.length) throw new Error(`${spec.material}_${spec.slot}_${spec.tier} 无法生成图标`);
  const size = bounds.getSize(new T.Vector2());
  const middle = bounds.getCenter(new T.Vector2());
  const scale = 56 / Math.max(size.x, size.y);
  const polygons = triangles.sort((a, b) => a.depth - b.depth).map(({ vertices, fill }) => {
    const points = vertices.map((vertex) =>
      `${(32 + (vertex.x - middle.x) * scale).toFixed(2)},${(32 - (vertex.y - middle.y) * scale).toFixed(2)}`).join(' ');
    return `<polygon points="${points}" fill="#${fill}" stroke="#${fill}" stroke-width=".18"/>`;
  });
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64">${polygons.join('')}</svg>`))
    .png().toBuffer();
}
