'''
hydra_paths.py - where everything lives, in one place and without side effects
(no folders are created), so config.py, run_gliders.py and fresh_start.py can
all share it.

Everything lives under $HYDRA_HOME (see docs/PATHS.md); the code folder holds
code only:
    config/mission/   deployment_<glider>.yml, battery_*.json  (the one place
                      you edit when a deployment starts)
    state/process/    per-glider fingerprints, sensor_list_<glider>.txt
    data/             <glider>/{from-glider,logs,archive}, cache/,
                      bathymetry_xyz/, bathymetry_image/
    products/         rawnc, L0-*, plots (rebuildable)
    www/interactive/  the pages a web server exposes
    logs/process/     run logs
'''
import os
from pathlib import Path

CODE_ROOT = Path(__file__).resolve().parent

_home = os.environ.get('HYDRA_HOME', '').strip()
if not _home:
    raise SystemExit(
        'HYDRA_HOME is not set. Point it at your deployment folder, e.g.\n'
        '  export HYDRA_HOME=~/Projects/HYDRA-2623\n'
        'See docs/PATHS.md.')

HYDRA_HOME   = Path(_home).expanduser().resolve()
MISSION_DIR  = HYDRA_HOME / 'config' / 'mission'
STATE_ROOT   = HYDRA_HOME / 'state' / 'process'
SENSOR_DIR   = STATE_ROOT
PRODUCTS_DIR = HYDRA_HOME / 'products'
HTML_ROOT    = HYDRA_HOME / 'www' / 'interactive'
LOG_DIR      = HYDRA_HOME / 'logs' / 'process'
DATA_DIR     = HYDRA_HOME / 'data'
VM_DATA_ROOT = str(DATA_DIR)


def known_gliders():
    '''Every glider with a deployment yml - that file is what makes a glider
    "configured" for the pipeline (and for ingest).'''
    return sorted(p.stem.replace('deployment_', '')
                  for p in MISSION_DIR.glob('deployment_*.yml'))
