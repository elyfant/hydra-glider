/**
 * Isolated diagnostic for the "SFMC - Bad Request" failure on
 * downloadGliderFilesModifiedAfter.
 *
 * Does NOT touch state/download_state.json - safe to run any time,
 * won't disturb the real pipeline. Writes each attempt's raw response
 * to ./scratch/ so you can inspect full HTML bodies, not just the
 * 1000-char preview the production code keeps.
 *
 * Usage:
 *   node scripts/testDownloadFormats.js [gliderName] [folder]
 *   node scripts/testDownloadFormats.js selkie from-glider
 *
 * Run from the project root (needs config/ to be found by the `config` module).
 */
const fs = require("fs");
const path = require("path");
require("../src/paths"); // HYDRA_HOME first, then the SDK
const sfmc = require("sfmc");

const gliderName = process.argv[2] || "selkie";
const folder = process.argv[3] || "from-glider";

const SCRATCH_DIR = path.join(__dirname, "..", "scratch");
fs.mkdirSync(SCRATCH_DIR, { recursive: true });

function pad(n) {
    return String(n).padStart(2, "0");
}

// A safely "far enough in the past" instant so every format below should,
// in principle, return real files if the endpoint/params are otherwise fine.
function pastInstant() {
    const d = new Date(Date.now() - 24 * 60 * 60 * 1000); // 24h ago
    return d;
}

function isoWithMillis(d) {
    return d.toISOString(); // 2026-07-21T10:00:00.123Z
}

function isoZeroMillis(d) {
    return d.toISOString().replace(/\.\d{3}Z$/, ".000Z"); // 2026-07-21T10:00:00.000Z
}

function isoNoMillis(d) {
    return d.toISOString().replace(/\.\d{3}Z$/, "Z"); // 2026-07-21T10:00:00Z
}

function spaceSeparated(d) {
    // Matches the format SFMC itself returns elsewhere, e.g.
    // active-deployment's startDateTime: "2026-05-03 19:25:00"
    return (
        `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ` +
        `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
    );
}

function spaceSeparatedNoSeconds(d) {
    return (
        `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ` +
        `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
    );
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

async function attempt({ label, accessToken, lastModifiedAfter, filter }) {
    const safeLabel = label.replace(/[^a-z0-9_-]/gi, "_");
    const outPath = path.join(SCRATCH_DIR, `${gliderName}_${folder}_${safeLabel}.zip`);

    console.log("\n----------------------------------------");
    console.log(`Attempt: ${label}`);
    console.log(`  lastModifiedAfter = ${JSON.stringify(lastModifiedAfter)}`);
    console.log(`  filter            = ${JSON.stringify(filter)}`);

    let sdkError = null;
    try {
        await sfmc.glider.downloadGliderFilesModifiedAfter(
            accessToken,
            gliderName,
            folder,
            filter,
            lastModifiedAfter,
            outPath
        );
    } catch (error) {
        sdkError = error;
    }

    const exists = fs.existsSync(outPath);
    const size = exists ? fs.statSync(outPath).size : 0;
    const validZip = exists && size > 0 && isValidZipHeader(outPath);

    if (validZip) {
        console.log(`  RESULT: SUCCESS - valid ZIP, ${size} bytes -> ${outPath}`);
        return { label, success: true, size };
    }

    console.log(`  RESULT: FAILED (sdkError=${sdkError === null ? "null" : String(sdkError)})`);

    if (exists) {
        const body = fs.readFileSync(outPath, "utf8");
        const htmlPath = `${outPath}.html`;
        fs.writeFileSync(htmlPath, body, "utf8");
        console.log(`  Full response body (${body.length} chars) saved to: ${htmlPath}`);

        // Try to surface anything that looks like an actual error message,
        // not just boilerplate CSS/head tags.
        const bodyMatch = body.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
        if (bodyMatch) {
            const text = bodyMatch[1]
                .replace(/<[^>]+>/g, " ")
                .replace(/\s+/g, " ")
                .trim();
            console.log(`  Extracted <body> text: ${text.slice(0, 500)}`);
        }
    } else {
        console.log("  No response file was written at all.");
    }

    return { label, success: false };
}

async function main() {
    console.log(`Testing against glider=${gliderName} folder=${folder}`);

    const auth = await sfmc.accessToken.getAccessToken();
    if (!auth?.token) {
        throw new Error("Could not obtain access token.");
    }
    console.log("Authenticated OK.");

    const d = pastInstant();

    const results = [];

    // Control: does the plain (non-modified-after) endpoint work at all,
    // right now, for this glider/folder? If this also fails the same way,
    // the problem is broader than the date param.
    console.log("\n=== CONTROL: plain downloadGliderFiles (no lastModifiedAfter) ===");
    {
        const outPath = path.join(SCRATCH_DIR, `${gliderName}_${folder}_control.zip`);
        let sdkError = null;
        try {
            await sfmc.glider.downloadGliderFiles(auth.token, gliderName, folder, "*", outPath);
        } catch (error) {
            sdkError = error;
        }
        const exists = fs.existsSync(outPath);
        const size = exists ? fs.statSync(outPath).size : 0;
        const validZip = exists && size > 0 && isValidZipHeader(outPath);
        console.log(
            validZip
                ? `  RESULT: SUCCESS - valid ZIP, ${size} bytes`
                : `  RESULT: FAILED (sdkError=${sdkError === null ? "null" : String(sdkError)}, size=${size})`
        );
        if (exists && !validZip) {
            const body = fs.readFileSync(outPath, "utf8");
            console.log(`  Body preview: ${body.slice(0, 300)}`);
        }
    }

    console.log("\n=== Testing lastModifiedAfter formats ===");
    for (const [label, value] of [
        ["iso_with_millis", isoWithMillis(d)],
        ["iso_zero_millis", isoZeroMillis(d)],
        ["iso_no_millis", isoNoMillis(d)],
        ["space_separated", spaceSeparated(d)],
        ["space_separated_no_seconds", spaceSeparatedNoSeconds(d)],
    ]) {
        await attempt({
            label,
            accessToken: auth.token,
            lastModifiedAfter: value,
            filter: "*",
        });
    }

    console.log("\n=== Testing filter variations (using space_separated date, best guess so far) ===");
    for (const [label, filterValue] of [
        ["filter_star", "*"],
        ["filter_empty_string", ""],
    ]) {
        await attempt({
            label: `filtertest_${label}`,
            accessToken: auth.token,
            lastModifiedAfter: spaceSeparated(d),
            filter: filterValue,
        });
    }

    console.log("\nDone. Check ./scratch/ for any saved .html bodies from failed attempts.");
}

main().catch((error) => {
    console.error("Diagnostic script failed:");
    console.error(error);
    process.exitCode = 1;
});
