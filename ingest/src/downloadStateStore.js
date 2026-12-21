const fs = require("fs");
const path = require("path");

const paths = require("./paths");

const stateFilePath = path.join(paths.stateDir, "download_state.json");

function loadDownloadState() {
    try {
        if (!fs.existsSync(stateFilePath)) {
            return {};
        }

        const content = fs.readFileSync(stateFilePath, "utf8").trim();

        if (!content) {
            return {};
        }

        return JSON.parse(content);
    } catch (error) {
        throw new Error(
            `Failed to load download state from ${stateFilePath}: ${error.message}`
        );
    }
}

function saveDownloadState(state) {
    const stateDirectory = path.dirname(stateFilePath);

    fs.mkdirSync(stateDirectory, {
        recursive: true
    });

    const temporaryPath = `${stateFilePath}.tmp`;

    fs.writeFileSync(
        temporaryPath,
        `${JSON.stringify(state, null, 2)}\n`,
        "utf8"
    );

    fs.renameSync(temporaryPath, stateFilePath);
}

module.exports = {
    loadDownloadState,
    saveDownloadState
};
