const fs = require("fs");
const path = require("path");
const paths = require("./paths");
const YAML = require("yaml");

/*
 * The glider list comes from the mission folder: one deployment_<glider>.yml
 * per glider. The file name is the SFMC glider name, and its
 * metadata.deployment_start becomes the glider's initialModifiedAfter.
 */
function loadGlidersFromMission(missionDir, overrides) {
    if (!fs.existsSync(missionDir)) {
        throw new Error(`Missing mission folder: ${missionDir}`);
    }

    const files = fs.readdirSync(missionDir)
        .filter((f) => /^deployment_.+\.yml$/.test(f))
        .sort();

    if (files.length === 0) {
        throw new Error(
            `No deployment_<glider>.yml files in ${missionDir}`
        );
    }

    const gliders = {};

    for (const file of files) {
        const name = file.replace(/^deployment_/, "").replace(/\.yml$/, "");
        let doc;

        try {
            doc = YAML.parse(
                fs.readFileSync(path.join(missionDir, file), "utf8")
            ) || {};
        } catch (error) {
            throw new Error(`Failed to parse ${file}: ${error.message}`);
        }

        const declared = doc.metadata?.glider_name;
        if (declared && declared !== name) {
            throw new Error(
                `${file}: metadata.glider_name is "${declared}" but the ` +
                `file name says "${name}". They must match.`
            );
        }

        const glider = {};
        const start = doc.metadata?.deployment_start ?? doc.deployment_start;
        if (start) {
            const date = new Date(`${String(start).slice(0, 10)}T00:00:00.000Z`);
            if (!Number.isNaN(date.getTime())) {
                glider.initialModifiedAfter = date.toISOString();
            }
        }

        gliders[name] = { ...glider, ...(overrides?.[name] || {}) };
    }

    for (const name of Object.keys(overrides || {})) {
        if (!(name in gliders)) {
            console.warn(
                `ingest.json lists glider "${name}" but there is no ` +
                `deployment_${name}.yml; ignoring it.`
            );
        }
    }

    return gliders;
}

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

    const overrides =
        config.sfmc && typeof config.sfmc.gliders === "object" &&
        !Array.isArray(config.sfmc.gliders)
            ? config.sfmc.gliders
            : undefined;

    config.sfmc = config.sfmc || {};
    config.sfmc.gliders = loadGlidersFromMission(
        paths.missionDir,
        overrides
    );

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
