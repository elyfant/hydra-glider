# Example configuration

`deploy/new_cruise.sh` copies this into a new cruise's `config/mission/`
(or copy it by hand) when a deployment starts; edit it there. Everything you change for a deployment is in that one folder:

- `deployment_<glider>.yml` -- one per glider. The file name is the SFMC glider
  name and IS the glider list for both ingest and process; it must match
  `metadata.glider_name` inside. `metadata.deployment_start` is the date
  processing starts from: earlier files are ignored. (Ingest carries it as
  `initialModifiedAfter`, but downloads are not yet limited by it.)
- `battery_*.json` -- battery model and scenarios.
- `ingest.json` -- download folders and forwarding switches. Download
  location is NOT set here: it is always `$HYDRA_HOME/data`.

The SFMC login goes in `$HYDRA_HOME/config/secrets/local.json` (chmod 600),
never in this repo.

`deployment.template.yml` is the starting point for a new glider: `new_cruise.sh`
fills in the glider name, serial and start date; the instrument serials marked
`TODO` must be filled in by hand.
