/**
 * Tests exactly what happens on a "first run" for a glider: download
 * everything modified after config.sfmc.gliders[gliderName].initialModifiedAfter.
 *
 * Uses your real config/app.json value directly - no synthetic dates.
 * Does NOT touch state/download_state.json.
 *
 * Usage (run from project root):
 *   node scripts/testInitialDownload.js selkie from-glider
 */
const fs = require("fs");
const path = require("path");
require("../src/paths"); // HYDRA_HOME first, then the SDK
const sfmc = require("sfmc");
const { loadConfig } = require("../src/config");

const gliderName = process.argv[2] || "selkie";
const folder = process.argv[3] || "from-glider";

const SCRATCH_DIR = path.join(__dirname, "..", "scratch");
fs.mkdirSync(SCRATCH_DIR, { recursive: true });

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

async function main() {
    const config = loadConfig();

    const gliderConfig = config.sfmc?.gliders?.[gliderName];
    const initialModifiedAfter = gliderConfig?.initialModifiedAfter;

    if (!initialModifiedAfter) {
        throw new Error(
            `No initialModifiedAfter configured for "${gliderName}" in config/app.json`
        );
    }

    const filter = config.download?.filter || "*";

    console.log(`Glider:              ${gliderName}`);
    console.log(`Folder:              ${folder}`);
    console.log(`initialModifiedAfter: ${initialModifiedAfter}  (straight from config/app.json)`);
    console.log(`Filter:              ${filter}`);

    const auth = await sfmc.accessToken.getAccessToken();
    if (!auth?.token) {
        throw new Error("Could not obtain access token.");
    }
    console.log("Authenticated OK.");

    const outPath = path.join(
        SCRATCH_DIR,
        `${gliderName}_${folder}_initial_${Date.now()}.zip`
    );

    console.log(`\nCalling downloadGliderFilesModifiedAfter -> ${outPath}`);

    let sdkError = null;
    try {
        await sfmc.glider.downloadGliderFilesModifiedAfter(
            auth.token,
            gliderName,
            folder,
            filter,
            initialModifiedAfter,
            outPath
        );
    } catch (error) {
        sdkError = error;
    }

    const exists = fs.existsSync(outPath);
    const size = exists ? fs.statSync(outPath).size : 0;
    const validZip = exists && size > 0 && isValidZipHeader(outPath);

    console.log("\n----------------------------------------");
    if (validZip) {
        console.log(`SUCCESS - valid ZIP, ${size} bytes -> ${outPath}`);
        console.log("\nUnzip it to see what came back:");
        console.log(`  unzip -l "${outPath}"`);
        return;
    }

    console.log(`FAILED (sdkError=${sdkError === null ? "null" : String(sdkError)}, size=${size})`);

    if (exists) {
        const body = fs.readFileSync(outPath, "utf8");
        const htmlPath = `${outPath}.html`;
        fs.writeFileSync(htmlPath, body, "utf8");
        console.log(`Full response body (${body.length} chars) saved to: ${htmlPath}`);

        const bodyMatch = body.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
        if (bodyMatch) {
            const text = bodyMatch[1]
                .replace(/<[^>]+>/g, " ")
                .replace(/\s+/g, " ")
                .trim();
            console.log(`\nExtracted <body> text:\n${text}`);
        } else {
            console.log("\nFull raw body:");
            console.log(body);
        }
    } else {
        console.log("No response file was written at all - likely a network/connection error.");
    }
}

main().catch((error) => {
    console.error("Script failed:");
    console.error(error);
    process.exitCode = 1;
});
