/*
 * paths.js - where config, state, data, the status page and logs live.
 * Require this BEFORE the SFMC SDK: in HYDRA_HOME mode it points the SDK's
 * own config loader (node-config) at the secrets folder.
 *
 *   HYDRA_HOME set    the deployment layout (docs/PATHS.md):
 *                       config/app.json            what to download
 *                       config/secrets/local.json  SFMC login (chmod 600)
 *                       state/ingest/              download + monitor state
 *                       data/                      <glider>/<folder>/ downloads
 *                       www/status/                the status page
 *                       logs/ingest/
 *   HYDRA_HOME unset  the legacy layout, everything beside the code.
 *                     Behaviour is unchanged.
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
const HYDRA_HOME = rawHome ? path.resolve(expandHome(rawHome)) : null;

let paths;
if (HYDRA_HOME) {
    paths = {
        configDir: path.join(HYDRA_HOME, "config"),
        secretsDir: path.join(HYDRA_HOME, "config", "secrets"),
        stateDir: path.join(HYDRA_HOME, "state", "ingest"),
        dataRoot: path.join(HYDRA_HOME, "data"),
        wwwDir: path.join(HYDRA_HOME, "www", "status"),
        logsDir: path.join(HYDRA_HOME, "logs", "ingest")
    };
    // The vendor SDK reads local.json through node-config; this is how it
    // finds the secrets without them living in the code folder.
    if (!process.env.NODE_CONFIG_DIR) {
        process.env.NODE_CONFIG_DIR = paths.secretsDir;
    }
} else {
    paths = {
        configDir: path.join(CODE_ROOT, "config"),
        secretsDir: path.join(CODE_ROOT, "config"),
        stateDir: path.join(CODE_ROOT, "state"),
        dataRoot: null, // legacy: download.localBasePath in app.json decides
        wwwDir: path.join(CODE_ROOT, "public"),
        logsDir: path.join(CODE_ROOT, "logs")
    };
}

module.exports = {
    CODE_ROOT,
    HYDRA_HOME,
    expandHome,
    ...paths,
    appConfigPath: path.join(paths.configDir, "app.json")
};
