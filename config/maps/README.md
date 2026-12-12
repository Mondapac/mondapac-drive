# Base map extracts

One file per Market: the area of the self-hosted base map the operations panel draws (handoff
61). `pnpm map:fetch --market <CODE>` cuts that area out of the latest Protomaps daily build
(OpenStreetMap data) into `<CODE>.pmtiles`, with the style's fonts and sprites.

- `bbox`: `[west, south, east, north]` in degrees. It covers the Market's service areas
  (`config/service-areas/<CODE>.json`) with a margin; AU is Greater Brisbane.
- `maxZoom`: the deepest zoom kept; 15 shows streets and buildings, and each step up roughly
  doubles the file.
