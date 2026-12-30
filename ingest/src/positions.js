/*
 * positions.js - push each new glider GPS fix to another system as NMEA over UDP.
 *
 * Two sources, like alerts.js:
 *   feed()      the live surface dialog, as the glider is talking
 *   scanLogs()  the newest fix in the log files, after each download
 *
 * Each fix is sent once: $GPGGA (glider position) then $GPHDT (TRUE bearing
 * from that position to the current waypoint, worked out here).
 *
 * Settings: config/mission/positions.json, re-read for every fix
 *   { "maxAgeHours": 6,
 *     "gliders": { "unit_1272": { "host": "192.0.2.10", "port": 5101,
 *                                 "waypointPort": null } } }
 * waypointPort, if set, also gets a $GPGGA of the waypoint.
 * Gliders not listed are not sent. No file means nothing is sent.
 */
const fs = require("fs");
const path = require("path");
const dgram = require("dgram");
const paths = require("./paths");

const SETTINGS = path.join(paths.missionDir, "positions.json");
const STATE = path.join(paths.stateDir, "positions.json");
// what last left this server, for the status page
const SENT = path.join(paths.stateDir, "positions_sent.json");
const WAIT_MS = 10000;   // for the Waypoint line that follows a fix

const live = new Map();  // glider -> { text, now, fix, waypoint, timer }

function readJson(file) {
    try {
        return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (error) {
        if (error.code !== "ENOENT") {
            console.error(`Cannot read ${file}: ${error.message}`);
        }
        return {};
    }
}

/* one line of surface dialog; returns "fix" or "waypoint" if it was one */
function parse(s, text) {
    let m = text.match(/Curr Time: \w{3} (\w{3})\s+(\d+) ([\d:]+) (\d{4})/);
    if (m) {
        s.now = Date.parse(`${m[2]} ${m[1]} ${m[4]} ${m[3]} UTC`);
        return;
    }
    m = text.match(/GPS Location:\s*(-?[\d.]+) N\s+(-?[\d.]+) E measured\s+([\d.e+]+) secs ago/);
    if (m && s.now) {
        const [lat, lon, age] = m.slice(1).map(Number);
        if (Math.abs(lat) <= 9000 && Math.abs(lon) <= 18000 && age < 1e7) {
            s.fix = { time: s.now - age * 1000, lat, lon };
            return "fix";
        }
        return;
    }
    m = text.match(/Waypoint: \((-?[\d.]+),(-?[\d.]+)\)/);
    if (m) {
        s.waypoint = { lat: Number(m[1]), lon: Number(m[2]) };
        return "waypoint";
    }
}

/* NMEA ddmm.mmmm (signed) to radians */
function radians(v) {
    const a = Math.abs(v);
    const d = Math.floor(a / 100);
    return Math.sign(v) * (d + (a - d * 100) / 60) * Math.PI / 180;
}

function bearing(from, to) {
    const [p, q] = [radians(from.lat), radians(to.lat)];
    const d = radians(to.lon) - radians(from.lon);
    const deg = Math.atan2(Math.sin(d) * Math.cos(q),
        Math.cos(p) * Math.sin(q) - Math.sin(p) * Math.cos(q) * Math.cos(d)) * 180 / Math.PI;
    return (deg + 360) % 360;
}

function sentence(body) {
    let sum = 0;
    for (const c of body) sum ^= c.charCodeAt(0);
    return `$${body}*${sum.toString(16).toUpperCase().padStart(2, "0")}`;
}

function gga(time, lat, lon) {
    const clock = new Date(Math.round(time / 1000) * 1000)
        .toISOString().slice(11, 19).replace(/:/g, "");
    const field = (v, width) => Math.abs(v).toFixed(4).padStart(width, "0");
    return sentence(`GPGGA,${clock}.00,${field(lat, 9)},${lat >= 0 ? "N" : "S"},` +
        `${field(lon, 10)},${lon >= 0 ? "E" : "W"},1,08,1.0,0.0,M,0.0,M,,`);
}

function messages(fix, waypoint, target) {
    const main = [gga(fix.time, fix.lat, fix.lon)];
    if (waypoint) {
        main.push(sentence(`GPHDT,${bearing(fix, waypoint).toFixed(1)},T`));
    }
    const out = main.map((text) => ({ port: target.port, text }));
    if (waypoint && target.waypointPort) {
        out.push({ port: target.waypointPort, text: gga(fix.time, waypoint.lat, waypoint.lon) });
    }
    return out;
}

function transmit(host, list) {
    const socket = dgram.createSocket("udp4");
    return list.reduce((chain, m) => chain.then(() => new Promise((resolve, reject) =>
        socket.send(`${m.text}\r\n`, m.port, host,
            (error) => (error ? reject(error) : resolve())))),
    Promise.resolve()).finally(() => socket.close());
}

function write(file, data) {
    fs.mkdirSync(paths.stateDir, { recursive: true });
    fs.writeFileSync(file + ".tmp", JSON.stringify(data, null, 2));
    fs.renameSync(file + ".tmp", file);
}

/* a failure to record must never stop, or undo, a send */
function record(glider, host, list, fix, error) {
    try {
        const all = readJson(SENT);
        all[glider] = {
            at: new Date().toISOString(),
            fixAt: new Date(fix.time).toISOString(),
            host,
            ports: [...new Set(list.map((m) => m.port))],
            error: error ? error.message : null
        };
        write(SENT, all);
    } catch (e) {
        console.error(`Cannot record position send: ${e.message}`);
    }
}

/* send a fix unless it, or a later one, has already gone */
async function report(glider, fix, waypoint) {
    const settings = readJson(SETTINGS);
    const target = settings.gliders?.[glider];
    if (!target?.host || !target.port) return;
    if (Date.now() - fix.time > (settings.maxAgeHours ?? 6) * 36e5) return;

    const state = readJson(STATE);
    const last = state[glider] ? Date.parse(state[glider]) : 0;
    // the same fix reads a second or two differently from line to line
    if (fix.time - last < 30000) return;

    const save = (value) => {
        const s = readJson(STATE);
        s[glider] = value;
        write(STATE, s);
    };
    // recorded before sending, so the two sources cannot both send it
    save(new Date(fix.time).toISOString());
    const list = messages(fix, waypoint, target);
    try {
        await transmit(target.host, list);
        record(glider, target.host, list, fix);
        for (const m of list) {
            console.log(`Position sent ${glider} -> ${target.host}:${m.port} ${m.text}`);
        }
    } catch (error) {
        save(state[glider]);
        record(glider, target.host, list, fix, error);
        console.error(`Position NOT sent for ${glider}: ${error.message}`);
    }
}

function flush(glider) {
    const s = live.get(glider);
    if (!s?.timer) return;
    clearTimeout(s.timer);
    s.timer = null;
    report(glider, s.fix, s.waypoint)
        .catch((error) => console.error(`Position failed for ${glider}: ${error.message}`));
}

/* the live event's shape is not documented, so take every string in it */
function textOf(value) {
    if (typeof value === "string") return value;
    if (value && typeof value === "object") return Object.values(value).map(textOf).join("");
    return "";
}

function feed(glider, event) {
    try {
        const s = live.get(glider) || { text: "" };
        live.set(glider, s);
        const parts = (s.text + textOf(event)).split(/\r?\n/);
        s.text = parts.pop().slice(-2000);
        for (const part of parts) {
            const found = parse(s, part);
            if (found === "fix" && !s.timer) {
                s.timer = setTimeout(() => flush(glider), WAIT_MS);
            } else if (found === "waypoint") {
                flush(glider);
            }
        }
    } catch (error) {
        console.error(`Position check failed for ${glider}: ${error.message}`);
    }
}

/* newest fix, and newest waypoint, in the last few logs */
function latest(glider, config) {
    const dir = path.join(
        paths.expandHome(config.download?.localBasePath) || paths.dataRoot,
        glider, "logs");
    let fix = null;
    let waypoint = null;
    for (const name of fs.readdirSync(dir).filter((f) => f.endsWith(".log")).sort().slice(-5)) {
        const s = {};
        for (const part of fs.readFileSync(path.join(dir, name), "latin1").split(/\r?\n/)) {
            const found = parse(s, part);
            if (found === "fix" && (!fix || s.fix.time > fix.time)) fix = s.fix;
            if (found === "waypoint") waypoint = s.waypoint;
        }
    }
    return { fix, waypoint };
}

async function scanLogs(glider, config) {
    try {
        if (!readJson(SETTINGS).gliders?.[glider]) return;
        const { fix, waypoint } = latest(glider, config);
        if (fix) await report(glider, fix, waypoint);
    } catch (error) {
        console.error(`Position log scan failed for ${glider}: ${error.message}`);
    }
}

module.exports = { feed, scanLogs, latest, messages, transmit, record, sentLog: () => readJson(SENT), readSettings: () => readJson(SETTINGS) };
