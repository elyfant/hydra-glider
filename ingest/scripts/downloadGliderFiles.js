const fs = require("fs");
const path = require("path");
require("../src/paths"); // HYDRA_HOME first, then the SDK
const sfmc = require("sfmc");

const { loadConfig } = require("../src/config");

const config = loadConfig();

async function main() {
    const auth = await sfmc.accessToken.getAccessToken();

    const gliders = config.sfmc.gliders;
    const folders = config.download.folders;
    const filter = config.download.filter ?? "";
    const localBasePath = config.download.localBasePath;

    for (const [gliderName, gliderConfig] of Object.entries(gliders)) {
        const modifiedAfter = gliderConfig.initialModifiedAfter;

        if (!modifiedAfter) {
            throw new Error(
                `Missing initialModifiedAfter for glider "${gliderName}"`
            );
        }

        for (const remoteFolder of folders) {
            const outputDirectory = path.join(
                localBasePath,
                gliderName,
                remoteFolder
            );

            fs.mkdirSync(outputDirectory, { recursive: true });

            const safeTimestamp = modifiedAfter.replace(/[:.]/g, "-");

            const archivePath = path.join(
                outputDirectory,
                `${gliderName}-${remoteFolder}-${safeTimestamp}.zip`
            );

            console.log("");
            console.log(`Glider:        ${gliderName}`);
            console.log(`Remote folder: ${remoteFolder}`);
            console.log(`Modified after: ${modifiedAfter}`);
            console.log(`Filter:         ${filter || "(all files)"}`);
            console.log(`Output:         ${archivePath}`);

            await sfmc.glider.downloadGliderFilesModifiedAfter(
                auth.token,
                gliderName,
                remoteFolder,
                filter,
                modifiedAfter,
                archivePath
            );

            console.log("Download complete.");
        }
    }
}

main().catch((error) => {
    console.error("Download failed:");
    console.error(error);
    process.exitCode = 1;
});
