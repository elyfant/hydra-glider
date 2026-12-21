const fs = require("fs");
const path = require("path");
const paths = require("./paths");

function loadConfig() {
    const configPath = paths.appConfigPath;

    if (!fs.existsSync(configPath)) {
        throw new Error(
            `Missing configuration file: ${configPath}`
        );
    }

    let config;

    try {
        config = JSON.parse(
            fs.readFileSync(configPath, "utf8")
        );
    } catch (error) {
        throw new Error(
            `Failed to parse ${configPath}: ${error.message}`
        );
    }

    if (!config.sfmc) {
        throw new Error(
            "Configuration error: missing sfmc section"
        );
    }

    const gliders = config.sfmc.gliders;

    const validGliderConfiguration =
        Array.isArray(gliders) ||
        (
            gliders &&
            typeof gliders === "object" &&
            !Array.isArray(gliders)
        );

    if (!validGliderConfiguration) {
        throw new Error(
            "Configuration error: sfmc.gliders must be an array or object"
        );
    }

    if (
        Array.isArray(gliders) &&
        gliders.length === 0
    ) {
        throw new Error(
            "Configuration error: no gliders configured"
        );
    }

    if (
        !Array.isArray(gliders) &&
        Object.keys(gliders).length === 0
    ) {
        throw new Error(
            "Configuration error: no gliders configured"
        );
    }

    if (!config.download) {
        throw new Error(
            "Configuration error: missing download section"
        );
    }

    if (!config.download.localBasePath && !paths.dataRoot) {
        throw new Error(
            "Configuration error: missing download.localBasePath"
        );
    }

    if (
        !Array.isArray(config.download.folders) ||
        config.download.folders.length === 0
    ) {
        throw new Error(
            "Configuration error: download.folders must be a non-empty array"
        );
    }

    // "~" is not expanded by path.join, so do it here. With HYDRA_HOME set
    // the download folder can be left out and defaults to $HYDRA_HOME/data.
    config.download.localBasePath =
        paths.expandHome(config.download.localBasePath) || paths.dataRoot;

    return config;
}

module.exports = {
    loadConfig
};
