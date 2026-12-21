# Where things live

Code is separate from config, state, data, products and the web folder.
Both apps (`ingest/`, `process/`) need one variable, **`HYDRA_HOME`**, and
refuse to start without it:

```bash
export HYDRA_HOME=~/Projects/HYDRA-2623
```

```
$HYDRA_HOME/
├── config/
│   ├── mission/            EVERYTHING you edit when a deployment starts
│   │   ├── deployment_<glider>.yml   one per glider = the glider list for
│   │   │                             ingest AND process
│   │   ├── battery_*.json
│   │   └── ingest.json              download folders, forwarding switches
│   └── secrets/local.json  SFMC login. chmod 600. Never served, never in git.
├── state/
│   ├── ingest/             download_state.json, monitor.json, ...
│   └── process/            fingerprints, generated sensor_list_<glider>.txt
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
`HYDRA_HOME=~/Projects/<project>`. Example config: `config.example/`.

## Starting a deployment
1. Copy `config.example/mission/` to `$HYDRA_HOME/config/mission/`.
2. One `deployment_<glider>.yml` per glider. The file name must equal
   `metadata.glider_name` (the SFMC glider name); set `deployment_start`.
3. Put the SFMC login in `config/secrets/local.json`.
4. Restart ingest. Adding or removing a glider = adding or removing its yml.

## Rules
- The web server serves `www/` only, read-only. Nothing else is exposed.
- `ingest` writes `data/` and `state/ingest/`; `process` only *reads* `data/`.
- Sensor lists are generated (by `00_build_sensor_list.py`); never edit them.
- `~` in paths is expanded; no hardcoded home paths.
