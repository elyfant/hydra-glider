# Where things live

Code is separate from config, state, data, products and the web folder.
Both apps (`ingest/`, `process/`) read one variable, **`HYDRA_HOME`**.

```
$HYDRA_HOME/
├── config/
│   ├── app.json            ingest: gliders to follow, what to download
│   ├── mission/            process: deployment_<glider>.yml, battery_*.json
│   │                       (one active mission; archive by moving it away)
│   └── secrets/local.json  SFMC login. chmod 600. Never served, never in git.
├── state/
│   ├── ingest/             download_state.json, monitor.json, ...
│   └── process/            per-glider fingerprints, sensor_list_<glider>.txt
├── data/                   IMMUTABLE inputs, never copied between projects
│   ├── <glider>/{from-glider,archive,logs}/
│   ├── cache/              dbdreader *.cac, shared by all gliders, kept across missions
│   └── bathymetry_xyz/, bathymetry_image/
├── products/               rebuildable: rawnc, L0-*, plots (safe to delete)
├── www/                    the ONLY folder a web server exposes
│   ├── interactive/<glider>/<glider>.html, all_gliders.html
│   └── status/index.html
└── logs/{ingest,process}/
```

Typical values: ship server `HYDRA_HOME=/var/lib/hydra-glider`; Mac
`HYDRA_HOME=~/Projects/<YYYYMM-name>`.

## Legacy mode
With `HYDRA_HOME` unset both apps behave as before: files beside the code,
real-time data in `~/data/rt-data` (process) or `download.localBasePath`
(ingest). Remove this once everything has moved (step 3).

## Rules
- `~` in `app.json` paths is expanded (ingest); no hardcoded home paths.
- The web server serves `www/` only, read-only. Nothing else is exposed.
- `ingest` writes `data/` and `state/ingest/`; `process` only *reads* `data/`.
