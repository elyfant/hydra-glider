const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const sfmc = require("sfmc");

const STATE_FILE = path.join(
    __dirname,
    "..",
    "state",
    "download_state.json"
);

const MANIFEST_FILE = path.join(
    __dirname,
    "..",
    "state",
    "download_manifest.json"
);

/*
 * NOTE ON APPROACH (2026-07-21):
 *
 * sfmc.glider.downloadGliderFilesModifiedAfter() hits the same server
 * endpoint as downloadGliderFiles(), just with an extra `lastModifiedAfter`
 * query param. Testing showed the plain call succeeds reliably while every
 * variation of lastModifiedAfter (5 date formats, empty/`*` filter) fails
 * identically with a generic "SFMC - Bad Request" page. This points to a
 * server-side incompatibility with that parameter on this SFMC install,
 * not a client-side formatting bug.
 *
 * Workaround: always download the FULL folder contents, then do the
 * "only new files" filtering ourselves, client-side, using a manifest of
 * filename -> size already synced. This trades bandwidth (full folder
 * every sync, which will grow over the deployment) for reliability.
 * Worth revisiting with Teledyne support post-cruise; not worth blocking
 * on for a 2-week bridge solution.
 */

function loadJsonFile(filePath) {
    if (!fs.existsSync(filePath)) {
        return {};
    }
    try {
        const content = fs.readFileSync(filePath, "utf8").trim();
        return content ? JSON.parse(content) : {};
    } catch (error) {
        throw new Error(
            `Could not read ${filePath}: ${error.message}`
        );
    }
}

function saveJsonFile(filePath, data) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const temporaryPath = `${filePath}.tmp`;
    fs.writeFileSync(
        temporaryPath,
        `${JSON.stringify(data, null, 2)}\n`,
        "utf8"
    );
    fs.renameSync(temporaryPath, filePath);
}

function loadState() {
    return loadJsonFile(STATE_FILE);
}

function saveState(state) {
    saveJsonFile(STATE_FILE, state);
}

function loadManifest() {
    return loadJsonFile(MANIFEST_FILE);
}

function saveManifest(manifest) {
    saveJsonFile(MANIFEST_FILE, manifest);
}

function safeTimestamp(date) {
    return date
        .toISOString()
        .replace(/:/g, "-")
        .replace(/\.\d{3}Z$/, "Z");
}

function describeError(error) {
    if (error instanceof Error) {
        return { message: error.message, stack: error.stack };
    }
    if (error === null) {
        return {
            message: "SFMC SDK rejected the download with null.",
            rawValue: null
        };
    }
    if (error === undefined) {
        return { message: "SFMC SDK rejected the download with undefined." };
    }
    if (typeof error === "object") {
        try {
            return { message: JSON.stringify(error), rawValue: error };
        } catch {
            return { message: String(error) };
        }
    }
    return { message: String(error), rawValue: error };
}

function isValidZipHeader(filePath) {
    if (!fs.existsSync(filePath)) return false;
    const stats = fs.statSync(filePath);
    if (stats.size < 4) return false;
    const fd = fs.openSync(filePath, "r");
    try {
        const header = Buffer.alloc(4);
        fs.readSync(fd, header, 0, 4, 0);
        return (
            header[0] === 0x50 &&
            header[1] === 0x4b &&
            ((header[2] === 0x03 && header[3] === 0x04) ||
                (header[2] === 0x05 && header[3] === 0x06) ||
                (header[2] === 0x07 && header[3] === 0x08))
        );
    } finally {
        fs.closeSync(fd);
    }
}

function readResponsePreview(filePath, maxLength = 1000) {
    if (!fs.existsSync(filePath)) return null;
    try {
        return fs.readFileSync(filePath, "utf8").slice(0, maxLength);
    } catch {
        return "<binary or unreadable response>";
    }
}

function moveInvalidResponse(archivePath) {
    if (!fs.existsSync(archivePath)) return null;
    const invalidPath = `${archivePath}.html`;
    if (fs.existsSync(invalidPath)) fs.unlinkSync(invalidPath);
    fs.renameSync(archivePath, invalidPath);
    return invalidPath;
}

function removeFileIfPresent(filePath) {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
}

function removeDirIfPresent(dirPath) {
    if (fs.existsSync(dirPath)) {
        fs.rmSync(dirPath, { recursive: true, force: true });
    }
}

function recordFailure({ state, folderState, gliderName, folder, trigger, connectionEvent, errorDetails }) {
    folderState.lastAttemptAt = new Date().toISOString();
    folderState.lastAttemptStatus = "failed";
    folderState.lastTrigger = trigger;
    folderState.lastError = errorDetails;
    folderState.lastConnectionId = connectionEvent?.id ?? null;
    folderState.lastDeploymentId = connectionEvent?.gliderDeploymentId ?? null;
    saveState(state);

    console.error(`${gliderName}/${folder}: download failed.`);

    return { folder, status: "failed", error: errorDetails };
}

/*
 * Recursively walk a directory, returning [{ relPath, absPath, size }, ...]
 */
function walkFiles(rootDir, currentDir = rootDir, results = []) {
    for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
        const absPath = path.join(currentDir, entry.name);
        if (entry.isDirectory()) {
            walkFiles(rootDir, absPath, results);
        } else if (entry.isFile()) {
            const relPath = path.relative(rootDir, absPath);
            const size = fs.statSync(absPath).size;
            results.push({ relPath, absPath, size });
        }
    }
    return results;
}

function md5OfFile(absPath) {
    const buf = fs.readFileSync(absPath);
    return crypto.createHash("md5").update(buf).digest("hex");
}

// DOS 8.3-style partial-transfer artifacts, e.g. "01800013.scd" / ".tcd" / ".mcd".
// These are incomplete glider transfers, not usable data - skip by default.
// Override via config.download.excludeFilePattern (a regex source string) if needed.
const DEFAULT_EXCLUDE_FILE_PATTERN = "^[^/\\\\]{1,8}\\.[A-Za-z]cd$";

function getExcludeFileRegex(config) {
    const source = config.download?.excludeFilePattern || DEFAULT_EXCLUDE_FILE_PATTERN;
    return new RegExp(source, "i");
}

async function downloadFolder({
    accessToken,
    gliderName,
    folder,
    connectionEvent,
    config,
    state,
    manifest,
    trigger
}) {
    const destinationDirectory = path.join(
        config.download.localBasePath,
        gliderName,
        folder
    );
    fs.mkdirSync(destinationDirectory, { recursive: true });

    state[gliderName] ??= {};
    state[gliderName][folder] ??= {};
    const folderState = state[gliderName][folder];

    manifest[gliderName] ??= {};
    manifest[gliderName][folder] ??= {};
    const folderManifest = manifest[gliderName][folder];

    const requestStartedAt = new Date();
    const tmpZipPath = path.join(
        os.tmpdir(),
        `sfmc_${gliderName}_${folder}_${safeTimestamp(requestStartedAt)}.zip`
    );
    const tmpExtractDir = path.join(
        os.tmpdir(),
        `sfmc_${gliderName}_${folder}_${safeTimestamp(requestStartedAt)}_extracted`
    );

    console.log(`Downloading full ${gliderName}/${folder} (workaround: no server-side date filter)`);

    let sdkError = null;
    try {
        await sfmc.glider.downloadGliderFiles(
            accessToken,
            gliderName,
            folder,
            config.download.filter || "*",
            tmpZipPath
        );
    } catch (error) {
        sdkError = error;
    }

    const archiveExists = fs.existsSync(tmpZipPath);
    const archiveSize = archiveExists ? fs.statSync(tmpZipPath).size : 0;
    const validZip = archiveExists && archiveSize > 0 && isValidZipHeader(tmpZipPath);

    if (!validZip) {
        if (!archiveExists || archiveSize === 0) {
            removeFileIfPresent(tmpZipPath);
            const errorDetails = {
                ...describeError(sdkError),
                message:
                    sdkError === null
                        ? "SFMC did not produce a valid ZIP archive."
                        : describeError(sdkError).message,
                archiveSizeBytes: archiveSize,
                validZip: false
            };
            return recordFailure({ state, folderState, gliderName, folder, trigger, connectionEvent, errorDetails });
        }

        const responsePreview = readResponsePreview(tmpZipPath);
        const invalidResponsePath = moveInvalidResponse(tmpZipPath);
        const errorDetails = {
            ...describeError(sdkError),
            message: "SFMC returned a response that was not a valid ZIP archive.",
            invalidResponsePath,
            archiveSizeBytes: archiveSize,
            validZip: false,
            responsePreview
        };
        console.error(`${gliderName}/${folder}: SFMC response was not a valid ZIP archive.`);
        if (invalidResponsePath) console.error(`Invalid response saved as: ${invalidResponsePath}`);
        return recordFailure({ state, folderState, gliderName, folder, trigger, connectionEvent, errorDetails });
    }

    // Valid ZIP - extract and copy in only new/changed files.
    let extractedFiles;
    try {
        fs.mkdirSync(tmpExtractDir, { recursive: true });
        try {
            execFileSync("unzip", ["-o", "-q", tmpZipPath, "-d", tmpExtractDir], { stdio: "pipe" });
        } catch (unzipError) {
            // An empty server folder yields an empty zip: not an error.
            const text = `${unzipError.message}${unzipError.stderr || ""}${unzipError.stdout || ""}`;
            if (!/zipfile is empty/i.test(text)) throw unzipError;
        }
        extractedFiles = walkFiles(tmpExtractDir);
    } catch (error) {
        const errorDetails = {
            ...describeError(error),
            message: `Failed to extract downloaded ZIP: ${error.message}`
        };
        return recordFailure({ state, folderState, gliderName, folder, trigger, connectionEvent, errorDetails });
    }

    const excludeFileRegex = getExcludeFileRegex(config);

    let newCount = 0;
    let updatedCount = 0;
    let unchangedCount = 0;
    let skippedCount = 0;
    const skippedExamples = [];

    for (const file of extractedFiles) {
        const baseName = path.basename(file.relPath);
        if (excludeFileRegex.test(baseName)) {
            skippedCount++;
            if (skippedExamples.length < 5) skippedExamples.push(file.relPath);
            continue;
        }

        const existing = folderManifest[file.relPath];
        const isNew = !existing;
        const isChanged = existing && existing.size !== file.size;

        if (!isNew && !isChanged) {
            unchangedCount++;
            continue;
        }

        const destPath = path.join(destinationDirectory, file.relPath);
        fs.mkdirSync(path.dirname(destPath), { recursive: true });
        fs.copyFileSync(file.absPath, destPath);

        folderManifest[file.relPath] = {
            size: file.size,
            syncedAt: new Date().toISOString()
        };

        if (isNew) newCount++;
        else updatedCount++;
    }

    removeFileIfPresent(tmpZipPath);
    removeDirIfPresent(tmpExtractDir);

    folderState.lastSuccessfulDownloadAt = new Date().toISOString();
    folderState.lastSuccessfulCheckAt = new Date().toISOString();
    folderState.lastAttemptAt = new Date().toISOString();
    folderState.lastAttemptStatus = "downloaded";
    folderState.lastTrigger = trigger;
    folderState.lastConnectionId = connectionEvent?.id ?? null;
    folderState.lastDeploymentId = connectionEvent?.gliderDeploymentId ?? null;
    folderState.lastDownloadSizeBytes = archiveSize;
    folderState.lastNewFiles = newCount;
    folderState.lastUpdatedFiles = updatedCount;
    folderState.lastUnchangedFiles = unchangedCount;
    folderState.lastSkippedFiles = skippedCount;
    delete folderState.lastError;

    saveState(state);
    saveManifest(manifest);

    console.log(
        `${gliderName}/${folder}: synced. ${newCount} new, ${updatedCount} updated, ` +
        `${unchangedCount} unchanged, ${skippedCount} skipped (partial-transfer) ` +
        `(downloaded ${archiveSize} bytes total).`
    );
    if (skippedExamples.length > 0) {
        console.log(`  e.g. skipped: ${skippedExamples.join(", ")}`);
    }

    return {
        folder,
        status: newCount + updatedCount > 0 ? "downloaded" : "no-new-files",
        newCount,
        updatedCount,
        unchangedCount,
        skippedCount,
        downloadSizeBytes: archiveSize
    };
}

async function downloadGliderFiles({
    gliderName,
    connectionEvent = null,
    config,
    trigger = "disconnect"
}) {
    const folders = config.download?.folders;
    if (!Array.isArray(folders) || folders.length === 0) {
        throw new Error("download.folders must be a non-empty array.");
    }

    const state = loadState();
    const manifest = loadManifest();

    const auth = await sfmc.accessToken.getAccessToken();
    if (!auth?.token) {
        throw new Error("SFMC authentication did not return an access token.");
    }

    const results = [];
    for (const folder of folders) {
        try {
            const result = await downloadFolder({
                accessToken: auth.token,
                gliderName,
                folder,
                connectionEvent,
                config,
                state,
                manifest,
                trigger
            });
            results.push(result);
        } catch (error) {
            const errorDetails = describeError(error);
            console.error(`Unexpected download failure for ${gliderName}/${folder}:`);
            console.error(JSON.stringify(errorDetails, null, 2));
            results.push({ folder, status: "failed", error: errorDetails });
        }
    }

    const downloadedCount = results.filter((r) => r.status === "downloaded").length;
    const noNewFilesCount = results.filter((r) => r.status === "no-new-files").length;
    const failedCount = results.filter((r) => r.status === "failed").length;

    return {
        gliderName,
        trigger,
        connectionId: connectionEvent?.id ?? null,
        deploymentId: connectionEvent?.gliderDeploymentId ?? null,
        downloadedCount,
        noNewFilesCount,
        failedCount,
        folders: results
    };
}

module.exports = { downloadGliderFiles };
