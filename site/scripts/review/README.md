# Review copy

A build of the site that runs inside a claude.ai artifact, so the site can be clicked through and
commented on there. An artifact may load only its own files, holds at most 256 MiB, and refuses
paths starting with `_` and unknown file types, so the copy:

- builds with `PUBLIC_REVIEW_COPY=1` (`src/lib/review.ts`): basemap, relief and fonts come from
  the copy, and street-level tiles outside the detailed areas are cut from coarser ones;
- keeps only the area pages in `AREAS` (build.mjs); every other area opens on the map from
  `?area=<id>`, and its printable summary shows a note with a link to the live site;
- packs fetched data into 1 MiB chunks named `.woff2` (raw bytes; the name only gets them
  served) that `shim.js` serves back to `fetch()`, Range requests included;
- answers the address search from a gazetteer of towns, suburbs and named places.

Steps:

1. Run the "Review copy assets" workflow (Planetiler basemap + fonts) if the pre-release
   `review-copy-assets` is missing or stale, and download its files.
2. `python3 scripts/review/trim.py <area ids> 11` trims the basemap (edit its paths).
3. Relief: terrarium tiles z0-8 for South Africa as `terrain.pmtiles`.
4. `python3 scripts/review/ocean.py <ne_10m_ocean.geojson> <basemap.pmtiles> ocean.json` makes the open sea beyond the extract (put it beside the basemap).
5. `node scripts/review/build.mjs --assets <dir> --out <dir>`, then upload the output folder to the
   artifact in batches of at most 64 MiB.
