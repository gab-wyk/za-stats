// @ts-check
import { defineConfig } from "astro/config";
import { createHash } from "node:crypto";
import { JS_FLAG, MENU } from "./src/lib/inlinescripts.mjs";

// GitHub Pages serves this repository at https://<owner>.github.io/<repo>/.
// Override with SITE_URL / BASE_PATH for a custom domain.
const site = process.env.SITE_URL ?? "https://gab-wyk.github.io";
const base = process.env.BASE_PATH ?? "/za-stats";
// Optional cookie-free visit counts with GoatCounter (see layouts/Base.astro). The counting script is
// served from this site (public/stats/count.js), so only the count endpoint is an outside host.
const goatcounterCode = (process.env.PUBLIC_GOATCOUNTER_CODE ?? "").trim();
if (goatcounterCode && !/^[a-z0-9-]{2,50}$/.test(goatcounterCode))
  throw new Error(
    `PUBLIC_GOATCOUNTER_CODE must be a GoatCounter site code like "za-stats", got "${goatcounterCode}"`,
  );
const countHost = goatcounterCode ? `https://${goatcounterCode}.goatcounter.com` : null;
const outside = [
  "https://tiles.openfreemap.org",
  "https://nominatim.openstreetmap.org",
  "https://s3.amazonaws.com",
  // Aerial photos, when the reader picks them as the base map.
  "https://aerial.openstreetmap.org.za",
  // Live routes from a picked spot (walking to a place, driving to the nearest job centre):
  // FOSSGIS's public OSRM servers on OpenStreetMap roads, src/scripts/routing.ts.
  "https://routing.openstreetmap.de",
  ...(countHost ? [countHost] : []),
];

export default defineConfig({
  site,
  base,
  trailingSlash: "always",
  build: { format: "directory", inlineStylesheets: "auto" },
  // A Content-Security-Policy <meta> on every page, with hashes for Astro's inline scripts and
  // styles. GitHub Pages cannot send headers, so frame-ancestors (who may frame us) is not set.
  security: {
    csp: {
      directives: [
        "default-src 'self'",
        `img-src 'self' data: blob:${countHost ? ` ${countHost}` : ""}`,
        "font-src 'self'",
        `connect-src 'self' ${outside.join(" ")}`,
        "worker-src 'self' blob:",
        "child-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self' https: mailto:",
      ],
      // Base.astro's own inline scripts are not bundled, so Astro does not hash them: hash them here.
      scriptDirective: {
        resources: ["'self'"],
        hashes: [JS_FLAG, MENU].map(
          (js) =>
            /** @type {`sha256-${string}`} */ (`sha256-${createHash("sha256").update(js).digest("base64")}`),
        ),
      },
      // Components set colours in style attributes, so those stay allowed.
      styleDirective: { resources: ["'self'", { resource: "'unsafe-inline'", kind: "attribute" }] },
    },
  },
  vite: {
    build: { chunkSizeWarningLimit: 1200 },
    worker: { format: "es" },
  },
});
