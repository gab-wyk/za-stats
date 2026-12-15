// @ts-check
import { defineConfig } from "astro/config";

// GitHub Pages serves this repository at https://<owner>.github.io/<repo>/.
// Override with SITE_URL / BASE_PATH for a custom domain.
const site = process.env.SITE_URL ?? "https://gab-wyk.github.io";
const base = process.env.BASE_PATH ?? "/za-stats";
// Optional cookie-free analytics (see layouts/Base.astro): its script host must be allowed below.
const analyticsSrc = process.env.PUBLIC_ANALYTICS_DOMAIN
  ? new URL(process.env.PUBLIC_ANALYTICS_SRC ?? "https://plausible.io/js/script.js").origin
  : null;
const outside = [
  "https://tiles.openfreemap.org",
  "https://nominatim.openstreetmap.org",
  "https://s3.amazonaws.com",
  ...(analyticsSrc ? [analyticsSrc] : []),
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
        "img-src 'self' data: blob:",
        "font-src 'self'",
        `connect-src 'self' ${outside.join(" ")}`,
        "worker-src 'self' blob:",
        "child-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self' https: mailto:",
      ],
      scriptDirective: { resources: ["'self'", ...(analyticsSrc ? [analyticsSrc] : [])] },
      // Components set colours in style attributes, so those stay allowed.
      styleDirective: { resources: ["'self'", { resource: "'unsafe-inline'", kind: "attribute" }] },
    },
  },
  vite: {
    build: { chunkSizeWarningLimit: 1200 },
    worker: { format: "es" },
  },
});
