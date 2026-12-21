# hydra-glider

Real-time Slocum glider support for research cruises. It pulls glider files
from SFMC, builds data products and an interactive web page, and shows the
fleet's status for scientists and crew on the ship's network.

```
ingest/    Node.js   downloads glider files from SFMC, writes a status page
process/   Python    raw files -> netCDF -> plots and interactive HTML pages
deploy/    bash      new_cruise.sh creates a cruise folder on the server
config.example/      starting-point config for a cruise (copy, don't edit here)
docs/PATHS.md        where everything lives; read this first
```

Code and data are kept apart. Both apps need one variable, `HYDRA_HOME`: the
folder of the active cruise (config, secrets, data, state, products, web pages).
Nothing about a cruise or its data lives in this repo.

## Quick start

1. Create a cruise folder (names are `VESSEL-YYNN`, e.g. `HYDRA-2623`):
   ```bash
   deploy/new_cruise.sh HYDRA-2623 --gliders selkie:1104,unit_1272:1272 --start 2026-07-17 --set-current
   ```
2. Put the SFMC login in `<root>/shared/secrets/local.json` (chmod 600) and the
   dock server's `*.cac` files in `<root>/shared/cache/`. Fill in the `TODO`
   fields in `config/mission/deployment_<glider>.yml`.
3. Run ingest (Node 20):
   ```bash
   cd ingest && npm install
   HYDRA_HOME=<root>/current node src/index.js
   ```
4. Build the products (Python 3.12 or 3.13; tested on 3.13). The packages
   need a C compiler once, for `dbdreader`:
   ```bash
   cd process && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
   HYDRA_HOME=<root>/current .venv/bin/python fresh_start.py
   HYDRA_HOME=<root>/current .venv/bin/python run_gliders.py
   ```
5. Serve `<root>/current/www/` read-only with any web server.

## Requirements and things not in this repo
- **The SFMC Node.js SDK is proprietary** (Teledyne Webb Research, from a
  licensed SFMC installation) and is not included. Put a copy (or a symlink)
  at `ingest/vendor/sfmc/` (that folder is gitignored) and run `npm install`
  inside it first, so its own dependencies are present.
- `unzip` on the machine running ingest (it unpacks SFMC downloads);
  on Debian: `sudo apt install --no-install-recommends unzip`.
- An SFMC account with API access, and the matching `*.cac` cache files.
- The SDK currently turns TLS certificate checking off through the login
  file's `tlsRejectUnauthorized` setting. Prefer trusting the SFMC server's CA
  certificate and setting it to 1.
- The status page loads Leaflet and GEBCO tiles from the internet; offline
  ships need local copies.

## Status
Working: ingest, processing, status page, cruise creation. Still to do:
ingest-triggered rebuilds, service files (systemd), web server config.

History includes the earlier `sfmc_ingestion` and `Hydra-glider-vis` projects.
No licence has been chosen yet; until one is added, all rights are reserved.
