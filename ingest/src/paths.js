/*
 * paths.js - where config, state, data, the status page and logs live.
 * Require this BEFORE the SFMC SDK: it points the SDK's own config loader
 * (node-config) at the secrets folder.
 *
 * Everything lives under HYDRA_HOME (see docs/PATHS.md):
 *   config/mission/ingest.json         what to download
 *   config/mission/deployment_*.yml    one per glider = the glider list
 *   config/secrets/local.json          SFMC login (chmod 600)
 *   state/ingest/   data/   www/status/   logs/ingest/
 */
const path = require("path");
const os = require("os");

const CODE_ROOT = path.join(__dirname, "..");

function expandHome(p) {
    if (typeof p !== "string") {
        return p;
    }
    if (p === "~") {
        return os.homedir();
    }
    if (p.startsWith("~/")) {
        return path.join(os.homedir(), p.slice(2));
    }
    return p;
}

const rawHome = (process.env.HYDRA_HOME || "").trim();

if (!rawHome) {
    throw new Error(
        "HYDRA_HOME is not set. Point it at your deployment folder, e.g.\n" +
        "  export HYDRA_HOME=~/Projects/HYDRA-2623\n" +
        "See docs/PATHS.md."
    );
}

const HYDRA_HOME = path.resolve(expandHome(rawHome));

const paths = {
    configDir: path.join(HYDRA_HOME, "config"),
    missionDir: path.join(HYDRA_HOME, "config", "mission"),
    secretsDir: path.join(HYDRA_HOME, "config", "secrets"),
    stateDir: path.join(HYDRA_HOME, "state", "ingest"),
    dataRoot: path.join(HYDRA_HOME, "data"),
    wwwDir: path.join(HYDRA_HOME, "www", "status"),
    logsDir: path.join(HYDRA_HOME, "logs", "ingest")
};

// The vendor SDK reads local.json through node-config; this is how it finds
// the secrets without them living in the code folder.
if (!process.env.NODE_CONFIG_DIR) {
    process.env.NODE_CONFIG_DIR = paths.secretsDir;
}

module.exports = {
    CODE_ROOT,
    HYDRA_HOME,
    expandHome,
    ...paths,
    appConfigPath: path.join(paths.missionDir, "ingest.json")
};
