# Example configuration

Copy `mission/` to `$HYDRA_HOME/config/mission/` when a deployment starts and
edit it there. Everything you change for a deployment is in that one folder:

- `deployment_<glider>.yml` -- one per glider. The file name is the SFMC glider
  name and IS the glider list for both ingest and process; it must match
  `metadata.glider_name` inside. `metadata.deployment_start` is the first
  date to download from.
- `battery_*.json` -- battery model and scenarios.
- `ingest.json` -- download folders and forwarding switches. Download
  location is NOT set here: it is always `$HYDRA_HOME/data`.

The SFMC login goes in `$HYDRA_HOME/config/secrets/local.json` (chmod 600),
never in this repo.
