/**
 * The review copy: a build of the whole site that runs inside a claude.ai artifact, where a page
 * may load only its own files. Built with PUBLIC_REVIEW_COPY=1 by scripts/review/build.mjs, which
 * also packs the basemap, relief, fonts and other binary files into the copy (see
 * scripts/review/shim.js). The deployed site never sets it.
 */
import { url } from "./paths";

export const REVIEW_COPY = import.meta.env.PUBLIC_REVIEW_COPY === "1";

/** Basemap, relief and label fonts served from the copy itself. */
export const reviewMap = {
  vector: () => ({ tiles: ["zrtiles://{z}/{x}/{y}"], minzoom: 0, maxzoom: 14 }),
  terrain: () => `pmtiles://${url("rc/terrain.pmtiles")}`,
  glyphs: "zrglyph://{fontstack}/{range}.pbf",
  /** Aerial photos of a few places only (scripts/review/photo.mjs). */
  photo: "zrphoto://{z}/{x}/{y}",
  /** Natural Earth sea outside the basemap's extract (scripts/review/ocean.py). */
  ocean: () => url("rc/ocean.json"),
};

let registered = false;
/** Teach MapLibre the zrtiles://, pmtiles:// and zrglyph:// addresses that reviewMap uses. */
export async function registerReviewProtocols(ml: typeof import("maplibre-gl")): Promise<void> {
  if (registered) return;
  registered = true;
  const [{ PMTiles, Protocol }, { VectorTile }, { PbfReader, PbfWriter }] = await Promise.all([
    import("pmtiles"),
    import("@mapbox/vector-tile"),
    import("pbf"),
  ]);
  ml.addProtocol("pmtiles", new Protocol().tile);

  // The copy holds the whole country down to town detail and street detail only around the
  // metros and the areas it keeps (scripts/review/trim.py). Elsewhere a street-level tile is cut
  // from the deepest tile there is, so the map never goes blank.
  const basemap = new PMTiles(url("rc/basemap.pmtiles"));
  ml.addProtocol("zrtiles", async (params) => {
    const [z, x, y] = params.url.slice("zrtiles://".length).split("/").map(Number) as [
      number,
      number,
      number,
    ];
    const own = await basemap.getZxy(z, x, y);
    if (own?.data) return { data: own.data };
    for (let up = 1; up <= z; up++) {
      const s = 2 ** up;
      const parent = await basemap.getZxy(z - up, Math.floor(x / s), Math.floor(y / s));
      if (parent?.data) return { data: overzoom(parent.data, s, x % s, y % s) };
    }
    return { data: new ArrayBuffer(0) };
  });

  function overzoom(data: ArrayBuffer, s: number, cx: number, cy: number): ArrayBuffer {
    const tile = new VectorTile(new PbfReader(data));
    const out = new PbfWriter();
    for (const name of Object.keys(tile.layers)) {
      const layer = tile.layers[name];
      if (!layer) continue;
      const extent = layer.extent;
      const pad = extent / 8;
      const keys: string[] = [];
      const values: (string | number | boolean)[] = [];
      const keyIx = new Map<string, number>();
      const valIx = new Map<string, number>();
      const feats: { id: number | undefined; type: number; tags: number[]; geom: number[] }[] = [];
      for (let i = 0; i < layer.length; i++) {
        const f = layer.feature(i);
        const rings = f
          .loadGeometry()
          .map((ring) => ring.map((p) => [p.x * s - cx * extent, p.y * s - cy * extent] as [number, number]));
        const pts = rings.flat();
        if (!pts.length) continue;
        if (f.type === 1) {
          const inside = pts.filter(([px, py]) => px >= 0 && py >= 0 && px < extent && py < extent);
          if (!inside.length) continue;
          rings.splice(0, rings.length, inside);
        } else {
          const xs = pts.map((p) => p[0]);
          const ys = pts.map((p) => p[1]);
          if (Math.max(...xs) < -pad || Math.min(...xs) > extent + pad) continue;
          if (Math.max(...ys) < -pad || Math.min(...ys) > extent + pad) continue;
        }
        const tags: number[] = [];
        for (const [k, v] of Object.entries(f.properties)) {
          if (!keyIx.has(k)) keyIx.set(k, keys.push(k) - 1);
          const vk = `${typeof v}:${v}`;
          if (!valIx.has(vk)) valIx.set(vk, values.push(v) - 1);
          tags.push(keyIx.get(k)!, valIx.get(vk)!);
        }
        feats.push({ id: f.id, type: f.type, tags, geom: encodeGeometry(f.type, rings) });
      }
      if (!feats.length) continue;
      out.writeMessage(
        3,
        (_: unknown, pbf: InstanceType<typeof PbfWriter>) => {
          pbf.writeVarintField(15, layer.version ?? 2);
          pbf.writeStringField(1, name);
          for (const f of feats)
            pbf.writeMessage(
              2,
              (_: unknown, p: InstanceType<typeof PbfWriter>) => {
                if (f.id !== undefined) p.writeVarintField(1, f.id);
                p.writePackedVarint(2, f.tags);
                p.writeVarintField(3, f.type);
                p.writePackedVarint(4, f.geom);
              },
              null,
            );
          for (const k of keys) pbf.writeStringField(3, k);
          for (const v of values)
            pbf.writeMessage(
              4,
              (_: unknown, p: InstanceType<typeof PbfWriter>) => {
                if (typeof v === "string") p.writeStringField(1, v);
                else if (typeof v === "boolean") p.writeBooleanField(7, v);
                else if (Number.isInteger(v)) p.writeSVarintField(6, v);
                else p.writeDoubleField(3, v);
              },
              null,
            );
          pbf.writeVarintField(5, extent);
        },
        null,
      );
    }
    const bytes = out.finish();
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  }

  function encodeGeometry(type: number, rings: [number, number][][]): number[] {
    const g: number[] = [];
    let cx = 0;
    let cy = 0;
    const zz = (n: number) => (n << 1) ^ (n >> 31);
    const cmd = (id: number, count: number) => g.push((id & 7) | (count << 3));
    const move = (p: [number, number]) => {
      const x = Math.round(p[0]);
      const y = Math.round(p[1]);
      g.push(zz(x - cx), zz(y - cy));
      cx = x;
      cy = y;
    };
    if (type === 1) {
      const pts = rings.flat();
      cmd(1, pts.length);
      pts.forEach(move);
      return g;
    }
    for (const ring0 of rings) {
      let ring = ring0;
      if (type === 3 && ring.length > 1) {
        const a = ring[0]!;
        const b = ring[ring.length - 1]!;
        if (a[0] === b[0] && a[1] === b[1]) ring = ring.slice(0, -1);
      }
      if (ring.length < (type === 3 ? 3 : 2)) continue;
      cmd(1, 1);
      move(ring[0]!);
      cmd(2, ring.length - 1);
      ring.slice(1).forEach(move);
      if (type === 3) cmd(7, 1);
    }
    return g;
  }

  // Photos are sharp only around the example spots: elsewhere a tile is cut from the closest one above it.
  ml.addProtocol("zrphoto", async (params) => {
    const [z, x, y] = params.url.slice("zrphoto://".length).split("/").map(Number) as [
      number,
      number,
      number,
    ];
    for (let up = 0; up <= z; up++) {
      const s = 2 ** up;
      const res = await fetch(url(`rc/photo/${z - up}/${Math.floor(x / s)}/${Math.floor(y / s)}.jpg`));
      if (!res.ok) continue;
      if (!up) return { data: await res.arrayBuffer() };
      const side = 256 / s;
      const canvas = new OffscreenCanvas(256, 256);
      const img = await createImageBitmap(await res.blob());
      canvas.getContext("2d")!.drawImage(img, (x % s) * side, (y % s) * side, side, side, 0, 0, 256, 256);
      return { data: await (await canvas.convertToBlob()).arrayBuffer() };
    }
    return { data: new ArrayBuffer(0) };
  });

  ml.addProtocol("zrglyph", async (params) => {
    const m = /^zrglyph:\/\/([^/]+)\/(\d+-\d+)\.pbf$/.exec(params.url);
    const [, stack = "", range = ""] = m ?? [];
    if (!m) return { data: new ArrayBuffer(0) };
    // MapLibre asks for a comma-joined font stack; the copy holds the first font of each.
    const font = (decodeURIComponent(stack).split(",")[0] ?? "").trim();
    const res = await fetch(url(`rc/fonts/${font}/${range}.pbf`));
    return { data: res.ok ? await res.arrayBuffer() : new ArrayBuffer(0) };
  });
}
