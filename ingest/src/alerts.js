/*
 * alerts.js - send a Signal and/or ntfy message when a glider reports a NEW abort.
 *
 * Two sources, so one missing does not lose an alert:
 *   feed()      the live surface dialog, as the glider is talking
 *   scanLogs()  the log files after each download
 *
 * An abort is identified by its "last abort time", and each is sent once.
 * Aborts older than maxAgeHours are recorded but not sent.
 *
 * Settings: config/secrets/alerts.json (phone numbers stay out of git)
 *   { "signal": { "cli": "/usr/local/bin/signal-cli",
 *                 "account": "+15550000000",
 *                 "recipients": ["+15550000001"],
 *                 "groupId": "" },
 *     "ntfy": { "url": "https://ntfy.sh/a-long-random-topic" } }
 * Either block can be left out. Anyone who knows the ntfy topic can read it.
 * Without that file, new aborts are only written to the log.
 */
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const paths = require("./paths");

const STATE = path.join(paths.stateDir, "alerts.json");
const SETTINGS = path.join(paths.secretsDir, "alerts.json");
const RETRY_MS = 5 * 60 * 1000;

const buffers = new Map();   // glider -> unfinished text
const current = new Map();   // glider -> ABORT HISTORY block being read
const busy = new Map();      // abort key -> time of last attempt

function readJson(file, fallback) {
    try {
        return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (error) {
        if (error.code !== "ENOENT") {
            console.error(`Cannot read ${file}: ${error.message}`);
        }
        return fallback;
    }
}

function remember(glider, time) {
    const state = readJson(STATE, {});
    const seen = state[glider] || [];
    state[glider] = [...seen.filter((t) => t !== time), time].slice(-200);
    fs.mkdirSync(paths.stateDir, { recursive: true });
    fs.writeFileSync(STATE + ".tmp", JSON.stringify(state, null, 2));
    fs.renameSync(STATE + ".tmp", STATE);
}

function sendSignal(s, text) {
    const args = [
        // the service cannot write to the home folder, so keep Signal's keys here
        "--config", paths.expandHome(s.config) ||
            path.join(paths.secretsDir, "signal"),
        // --notify-self: alert the phone even when it is also the sender
        "-a", s.account, "send", "--notify-self", "-m", text,
        ...(s.groupId ? ["-g", s.groupId] : s.recipients)
    ];
    return new Promise((resolve, reject) => {
        execFile(paths.expandHome(s.cli) || "signal-cli", args,
            { timeout: 90000 }, (error, stdout, stderr) =>
                error ? reject(new Error(String(stderr || error.message)
                    .slice(0, 300))) : resolve());
    });
}

async function sendNtfy(n, text) {
    const response = await fetch(n.url, {
        method: "POST",
        body: text,
        headers: { Title: "Glider alert", Priority: "urgent" },
        signal: AbortSignal.timeout(30000)
    });
    if (!response.ok) {
        throw new Error(`ntfy answered HTTP ${response.status}`);
    }
}

/* the ways of sending that are filled in */
function channels() {
    const { signal: s, ntfy: n } = readJson(SETTINGS, {});
    const list = [];
    if (s && s.account && (s.groupId || (s.recipients || []).length)) {
        list.push(["signal", (text) => sendSignal(s, text)]);
    }
    if (n && n.url) {
        list.push(["ntfy", (text) => sendNtfy(n, text)]);
    }
    return list;
}

/* send on every channel; fails if none is set up or any one fails */
async function send(text) {
    const list = channels();
    if (!list.length) {
        throw new Error(`No alerts set up (${SETTINGS})`);
    }
    const results = await Promise.allSettled(list.map(([, f]) => f(text)));
    const failed = results.flatMap((r, i) => r.status === "rejected"
        ? [`${list[i][0]}: ${r.reason.message}`] : []);
    if (failed.length) {
        throw new Error(failed.join("; "));
    }
    return list.map(([name]) => name);
}

async function report(glider, abort, maxAgeHours = 24) {
    const key = `${glider} ${abort.time}`;
    if ((readJson(STATE, {})[glider] || []).includes(abort.time)) {
        return;
    }
    const ageH = (Date.now() - Date.parse(abort.time + "Z")) / 36e5;
    if (ageH > maxAgeHours) {
        remember(glider, abort.time);
        return;
    }
    if (Date.now() - (busy.get(key) || 0) < RETRY_MS) {
        return;
    }
    busy.set(key, Date.now());
    const text = [
        `ABORT ${glider} #${abort.total || "?"}`,
        `${abort.time.replace("T", " ")} UTC`,
        abort.cause, abort.details, abort.segment
    ].filter(Boolean).join("\n");
    console.log(`New abort: ${text.replace(/\n/g, " | ")}`);
    const list = channels();
    if (!list.length) {
        console.error(`Alert NOT sent for ${key}: nothing set up (${SETTINGS})`);
        return;
    }
    // each channel is remembered on its own, so a retry repeats only failures
    let allSent = true;
    for (const [name, deliver] of list) {
        const id = `${glider}:${name}`;
        if ((readJson(STATE, {})[id] || []).includes(abort.time)) {
            continue;
        }
        try {
            await deliver(text);
            remember(id, abort.time);
            console.log(`Alert sent by ${name} for ${key}.`);
        } catch (error) {
            allSent = false;
            console.error(`Alert NOT sent by ${name} for ${key}: ${error.message}`);
        }
    }
    if (allSent) {
        remember(glider, abort.time);
    }
}

/* one complete line of surface dialog */
function line(glider, text) {
    const m = text.match(
        /ABORT HISTORY: (total since reset|last abort \w+): ?(.*)/);
    if (!m) {
        return;
    }
    if (m[1] === "total since reset") {
        current.set(glider, { total: m[2].trim() });
        return;
    }
    const abort = current.get(glider) || {};
    abort[m[1].slice("last abort ".length)] = m[2].trim();
    current.set(glider, abort);
    // "mission" is the last line of the block
    if (m[1] === "last abort mission" &&
        /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(abort.time || "")) {
        current.delete(glider);
        return report(glider, { ...abort });
    }
}

/* the live event's shape is not documented, so take every string in it */
function textOf(value) {
    if (typeof value === "string") return value;
    if (Array.isArray(value)) return value.map(textOf).join("");
    if (value && typeof value === "object") {
        return Object.values(value).map(textOf).join("");
    }
    return "";
}

function feed(glider, event) {
    try {
        const parts = ((buffers.get(glider) || "") + textOf(event))
            .split(/\r?\n/);
        buffers.set(glider, parts.pop().slice(-2000));
        for (const part of parts) {
            line(glider, part);
        }
    } catch (error) {
        console.error(`Alert check failed for ${glider}: ${error.message}`);
    }
}

async function scanLogs(glider, config) {
    try {
        const dir = path.join(
            paths.expandHome(config.download?.localBasePath) || paths.dataRoot,
            glider, "logs");
        const newest = fs.readdirSync(dir)
            .filter((f) => f.endsWith(".log")).sort().slice(-5);
        for (const name of newest) {
            for (const part of fs.readFileSync(path.join(dir, name), "latin1")
                .split(/\r?\n/)) {
                await line(`${glider}`, part);
            }
        }
    } catch (error) {
        console.error(`Log abort scan failed for ${glider}: ${error.message}`);
    }
}

module.exports = { feed, scanLogs, send };
