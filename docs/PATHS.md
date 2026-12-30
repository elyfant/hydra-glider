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

## Cruises and the server layout
A cruise is named `VESSEL-YYNN`: vessel in capitals, `YY` the year, `NN` the
cruise's sequence number in that year (`HYDRA-2623`, `DAGON-2605`).
On the ship server each cruise is one folder; what outlives a cruise is shared:

```
/var/lib/hydra-glider/            (or $HYDRA_ROOT)
├── shared/{cache,secrets}/       *.cac files and SFMC login, used by every cruise
├── cruises/HYDRA-2623/           = HYDRA_HOME for that cruise
└── current -> cruises/HYDRA-2623 services use HYDRA_HOME=/var/lib/hydra-glider/current
```
Create one with `deploy/new_cruise.sh` (see `--help`):
```bash
deploy/new_cruise.sh HYDRA-2701 --gliders selkie:1104,unit_1272:1272 --start 2027-01-15 --set-current
```
It never overwrites a cruise. Switching cruise = `--set-current` (or re-point
`current`) and restart the services. The old cruise stays on disk untouched.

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

## Running as a service (server)
`deploy/install_ingest_service.sh` installs a systemd unit `hydra-ingest`
(starts at boot, restarts on failure, runs with `HYDRA_HOME=<root>/current`).
Logs: `journalctl -u hydra-ingest -f`. After switching `current` to a new
cruise: `sudo systemctl restart hydra-ingest`.

## Viewing the pages (server)
`deploy/install_web.sh` installs an nginx site (default port 8080) that serves
only `<root>/current/www/`, read-only: `/` redirects to `/status/`, and the
interactive pages are under `/interactive/`.

## Automatic processing
The ingester rebuilds a glider's pages (`run_gliders.py -g <glider>`) whenever
a download brings new files, and once for every glider when it starts. It needs
`process/.venv`. Turn off or tune with the `processing` block in `ingest.json`.

## Archiving a finished cruise
`deploy/archive_cruise.sh <ID>` writes `<root>/archive/<ID>.tar.gz` and a
checksum, includes the `.cac` cache, leaves out the SFMC login, verifies by
unpacking, and deletes nothing. Stop `hydra-ingest` (or switch cruise) first,
and copy the archive off the server.

## Abort alerts (Signal, ntfy)
The ingester sends one message for each new abort, seen live in the
surface dialog or in a downloaded log. Signal needs `signal-cli`; ntfy needs only
an `ntfy.url`. Both are set in
`config/secrets/alerts.json` (format at the top of `ingest/src/alerts.js`).
Test with `node scripts/testAlert.js`.

## Glider positions for other systems (NMEA over UDP)
Each new GPS fix of a glider listed in `config/mission/positions.json` is sent
once, as `$GPGGA` plus `$GPHDT` (true bearing to the waypoint). Format at the
top of `ingest/src/positions.js`. Preview with
`node scripts/testPosition.js <glider>`; add `--send` to transmit.
The status page shows each glider's ports and what was last sent. Sent does not mean received.
