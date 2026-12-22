/*
 * processing.js - rebuild a glider's pages after new files arrive.
 *
 * Runs `process/run_gliders.py -g <glider>` as a separate process, so a
 * failure or crash there can never stop downloading.
 *
 *  - one run at a time (saves memory, and the merged page is written once)
 *  - data arriving while a glider is waiting or running causes exactly one
 *    more run for it, however many downloads happen meanwhile
 *
 * Optional settings in ingest.json:
 *   "processing": { "enabled": true, "python": "/path/to/python",
 *                   "timeoutMinutes": 20 }
 */
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const paths = require("./paths");

const PROCESS_DIR = path.join(paths.CODE_ROOT, "..", "process");

const waiting = new Set();
let running = false;

function settings(config) {
    const p = config.processing || {};
    return {
        enabled: p.enabled !== false,
        python: paths.expandHome(p.python) ||
            path.join(PROCESS_DIR, ".venv", "bin", "python"),
        timeoutMs: (p.timeoutMinutes ?? 20) * 60 * 1000
    };
}

function runOne(gliderName, { python, timeoutMs }) {
    return new Promise((resolve) => {
        const started = Date.now();
        console.log(`Processing ${gliderName}...`);
        const child = spawn(
            python,
            ["run_gliders.py", "-g", gliderName, "--quiet"],
            {
                cwd: PROCESS_DIR,
                stdio: ["ignore", "inherit", "inherit"],
                env: {
                    ...process.env,
                    HYDRA_HOME: paths.HYDRA_HOME,
                    // matplotlib needs somewhere writable under the service
                    MPLCONFIGDIR: path.join(
                        paths.HYDRA_HOME, "state", "process", "matplotlib")
                }
            }
        );
        const timer = setTimeout(() => {
            console.error(`Processing ${gliderName} timed out; stopping it.`);
            child.kill("SIGKILL");
        }, timeoutMs);
        const done = (message) => {
            clearTimeout(timer);
            const secs = Math.round((Date.now() - started) / 1000);
            console.log(`Processing ${gliderName} ${message} after ${secs} s.`);
            resolve();
        };
        child.once("error", (e) => done(`could not start (${e.message})`));
        child.once("exit", (code, signal) => done(
            code === 0 ? "finished"
                : `FAILED (${signal || "exit " + code}), see logs/process`));
    });
}

async function drain(opts) {
    if (running) {
        return;
    }
    running = true;
    try {
        while (waiting.size) {
            const gliderName = waiting.values().next().value;
            waiting.delete(gliderName);
            await runOne(gliderName, opts);
        }
    } finally {
        running = false;
    }
}

/* Ask for a glider's pages to be rebuilt. Returns immediately. */
function queueProcessing(gliderName, config) {
    const opts = settings(config);
    if (!opts.enabled) {
        return;
    }
    if (!fs.existsSync(opts.python)) {
        console.warn(
            `Processing skipped: no Python at ${opts.python} ` +
            "(set up process/.venv, see README).");
        return;
    }
    waiting.add(gliderName);
    drain(opts).catch((e) => console.error(`Processing queue: ${e.stack}`));
}

module.exports = { queueProcessing };
