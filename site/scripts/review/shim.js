/*
 * Review copy runtime (see build.mjs). Loaded first on every page of the copy, before any module.
 *
 * 1. Finds the copy's root from this script's own address, for lib/paths.ts.
 * 2. Answers fetch() for files packed into rc/pack/*.woff2 (raw bytes; the name only gets them served) (basemap, relief, fonts, grids,
 *    ward and place files, data), including Range requests, so the site's code runs unchanged.
 * 3. Answers the address search (Nominatim) from a gazetteer of towns, suburbs and named places.
 * 4. Keeps navigation inside the copy: a link to a page the copy does not hold says so and offers
 *    the live site instead of opening an empty page.
 */
(() => {
  const me = document.currentScript;
  const ROOT = new URL("../", me.src).href;
  self.__ZROOT = ROOT;
  const LIVE = "https://gab-wyk.github.io/za-stats/";
  const realFetch = self.fetch.bind(self);

  let indexP;
  const index = () =>
    (indexP ??= realFetch(ROOT + "rc/pack.json").then((r) => {
      if (!r.ok) throw new Error("review pack index missing");
      return r.json();
    }));
  const chunks = new Map();
  const chunk = (i) => {
    let p = chunks.get(i);
    if (!p) {
      p = realFetch(`${ROOT}rc/pack/${i}.woff2`)
        .then((r) => {
          if (!r.ok) throw new Error(`pack chunk ${i}: HTTP ${r.status}`);
          return r.arrayBuffer();
        })
        .then((b) => new Uint8Array(b));
      p.catch(() => chunks.delete(i));
      chunks.set(i, p);
    }
    return p;
  };
  async function readRange(idx, start, end) {
    // [start, end) in the pack's address space
    const size = idx.chunk;
    const out = new Uint8Array(end - start);
    const first = Math.floor(start / size);
    const last = Math.floor((end - 1) / size);
    const parts = await Promise.all(Array.from({ length: last - first + 1 }, (_, k) => chunk(first + k)));
    parts.forEach((bytes, k) => {
      const base = (first + k) * size;
      const from = Math.max(start, base) - base;
      const to = Math.min(end, base + bytes.length) - base;
      out.set(bytes.subarray(from, to), base + from - start);
    });
    return out;
  }
  const TYPES = {
    json: "application/json",
    geojson: "application/geo+json",
    png: "image/png",
    pbf: "application/x-protobuf",
    pmtiles: "application/octet-stream",
    tif: "image/tiff",
    fgb: "application/octet-stream",
    svg: "image/svg+xml",
  };
  async function packed(path, req) {
    const idx = await index();
    const hit = idx.files[path];
    if (!hit) return null;
    const [at, len] = hit;
    const type = TYPES[path.split(".").pop()] ?? "application/octet-stream";
    const range = /bytes=(\d+)-(\d*)/.exec(req.headers.get("range") ?? "");
    if (range) {
      const s = Math.min(Number(range[1]), len);
      const e = range[2] ? Math.min(Number(range[2]) + 1, len) : len;
      const body = await readRange(idx, at + s, at + e);
      return new Response(body, {
        status: 206,
        headers: {
          "Content-Type": type,
          "Content-Length": String(e - s),
          "Content-Range": `bytes ${s}-${e - 1}/${len}`,
          "Accept-Ranges": "bytes",
          ETag: `"${idx.version}"`,
        },
      });
    }
    const body = await readRange(idx, at, at + len);
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": type,
        "Content-Length": String(len),
        "Accept-Ranges": "bytes",
        ETag: `"${idx.version}"`,
      },
    });
  }

  // Address search: the live site asks OpenStreetMap Nominatim, which the copy cannot reach.
  let gazP;
  const gazetteer = () => (gazP ??= packed("rc/gazetteer.json", new Request(ROOT)).then((r) => r.json()));
  const norm = (s) =>
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  async function geocode(u) {
    const q = u.searchParams.get("q") ?? "";
    const gaz = await gazetteer(); // [[name, lat, lon, kind, weight], ...]
    const tries = [q, ...q.split(",")].map((s) => norm(s).replace(/^\d+[a-z]?\s+/, "")).filter(Boolean);
    let best = null;
    for (const t of tries) {
      let score = -1;
      for (const g of gaz) {
        const n = g.n ?? (g.n = norm(g[0]));
        const s = n === t ? 3 : n.startsWith(t + " ") || t.startsWith(n + " ") ? 2 : n.includes(t) ? 1 : 0;
        if (s && (s > score || (s === score && g[4] > best[4]))) ((score = s), (best = g));
      }
      if (best && score >= 2) break;
    }
    const body = best
      ? [
          {
            lat: String(best[1]),
            lon: String(best[2]),
            display_name: `${best[0]}, ${best[3]} (review copy search)`,
          },
        ]
      : [];
    return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
  }

  self.fetch = async function (input, init) {
    const req = new Request(input, init);
    const u = new URL(req.url);
    if (u.href.startsWith(ROOT)) {
      const res = await packed(
        decodeURIComponent(u.pathname.slice(new URL(ROOT).pathname.length)),
        req,
      ).catch(() => null);
      if (res) return res;
      return realFetch(input, init);
    }
    if (u.hostname === "nominatim.openstreetmap.org") return geocode(u);
    if (u.origin !== location.origin)
      // Outside servers are blocked inside an artifact; answer at once instead of a console error.
      return new Response("Not available in the review copy", { status: 404 });
    return realFetch(input, init);
  };

  // Navigation: only some area pages are in the copy.
  const isPage = (u) => u.href.startsWith(ROOT) && !/\.[a-z0-9]+$/i.test(u.pathname);
  const rel = (u) => u.pathname.slice(new URL(ROOT).pathname.length).replace(/index\.html$/, "");
  const has = (idx, u) => {
    const p = rel(u);
    return idx.pages.includes(p) || idx.pages.includes(p.replace(/\/?$/, "/"));
  };
  // An area whose page is not in the copy opens on the one map page instead.
  const onMap = (u) => {
    const m = /^area\/([^/]+)\/$/.exec(rel(u).replace(/\/?$/, "/"));
    if (!m) return null;
    const q = new URLSearchParams(u.search);
    q.set("area", m[1]);
    return `${ROOT}?${q}`;
  };
  let toastEl;
  function toast(u) {
    toastEl?.remove();
    toastEl = document.createElement("div");
    toastEl.setAttribute("role", "status");
    toastEl.style.cssText =
      "position:fixed;z-index:99999;left:50%;bottom:20px;transform:translateX(-50%);max-width:min(92vw,30rem);background:#1a1817;color:#fff;padding:12px 16px;border-radius:10px;font:15px/1.4 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.3)";
    const live = LIVE + rel(u) + u.search + u.hash;
    toastEl.innerHTML = `This page isn't in the review copy. <a href="${live}" target="_blank" rel="noopener" style="color:#ffd27a">Open it on the live site</a> <button type="button" aria-label="Close" style="margin-left:8px;background:none;border:0;color:#fff;font-size:18px;cursor:pointer">×</button>`;
    toastEl.querySelector("button").onclick = () => toastEl.remove();
    document.body.append(toastEl);
    setTimeout(() => toastEl?.remove(), 9000);
  }
  index().then((idx) => {
    document.addEventListener(
      "click",
      (e) => {
        const a = e.target.closest?.("a[href]");
        if (!a || a.target === "_blank" || e.defaultPrevented) return;
        const u = new URL(a.href, location.href);
        if (isPage(u) && !has(idx, u)) {
          e.preventDefault();
          e.stopImmediatePropagation();
          const map = onMap(u);
          if (map) location.assign(map);
          else toast(u);
        }
      },
      true,
    );
    self.navigation?.addEventListener("navigate", (e) => {
      if (!e.cancelable || e.hashChange || e.downloadRequest) return;
      const u = new URL(e.destination.url);
      if (isPage(u) && !has(idx, u)) {
        e.preventDefault();
        toast(u);
      }
    });
  });
})();
