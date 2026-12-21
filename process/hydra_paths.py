'''
hydra_paths.py - where everything lives, in one place and without side effects
(no folders are created, nothing else is imported), so config.py, run_gliders.py
and fresh_start.py can all share it.

Two modes:

  HYDRA_HOME set     the deployment layout (see docs/PATHS.md). The code
                     folder holds code only; config, state, data, products and
                     the web folder live under $HYDRA_HOME:
                         config/mission/   deployment_<glider>.yml, battery_*.json
                         state/process/    fingerprints, sensor_list_<glider>.txt
                         data/             <glider>/{from-glider,logs,archive}, cache/,
                                           bathymetry_xyz/, bathymetry_image/
                         products/         rawnc, L0-*, plots (rebuildable)
                         www/interactive/  the pages a web server exposes
                         logs/process/     run logs

  HYDRA_HOME unset   the legacy layout: everything beside the code, and the
                     real-time data in ~/data/rt-data. Behaviour is unchanged.
'''
import os
from pathlib import Path

CODE_ROOT = Path(__file__).resolve().parent

_home = os.environ.get('HYDRA_HOME', '').strip()
HYDRA_HOME = Path(_home).expanduser().resolve() if _home else None

if HYDRA_HOME:
    MISSION_DIR  = HYDRA_HOME / 'config' / 'mission'
    STATE_ROOT   = HYDRA_HOME / 'state' / 'process'
    SENSOR_DIR   = STATE_ROOT
    PRODUCTS_DIR = HYDRA_HOME / 'products'
    HTML_ROOT    = HYDRA_HOME / 'www' / 'interactive'
    LOG_DIR      = HYDRA_HOME / 'logs' / 'process'
    DATA_DIR     = HYDRA_HOME / 'data'
    VM_DATA_ROOT = str(DATA_DIR)
else:
    MISSION_DIR  = CODE_ROOT
    STATE_ROOT   = CODE_ROOT / '.state'
    SENSOR_DIR   = CODE_ROOT
    PRODUCTS_DIR = CODE_ROOT
    HTML_ROOT    = CODE_ROOT / 'interactive'
    LOG_DIR      = CODE_ROOT / 'logs'
    DATA_DIR     = CODE_ROOT / 'data'
    VM_DATA_ROOT = '~/data/rt-data'


def known_gliders():
    '''Every glider with a deployment yml - that file is what makes a glider
    "configured" for the pipeline.'''
    return sorted(p.stem.replace('deployment_', '')
                  for p in MISSION_DIR.glob('deployment_*.yml'))
