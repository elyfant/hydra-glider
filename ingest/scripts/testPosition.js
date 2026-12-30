/*
 * Show the NMEA for a glider's newest logged fix; add --send to transmit it.
 *   HYDRA_HOME=... node scripts/testPosition.js unit_1272 [--send]
 */
const { loadConfig } = require("../src/config");
const positions = require("../src/positions");

const glider = process.argv[2];
const target = positions.readSettings().gliders?.[glider];

if (!target) {
    console.error(`${glider || "(no glider)"} is not listed in positions.json`);
    process.exit(1);
}

const { fix, waypoint } = positions.latest(glider, loadConfig());
if (!fix) {
    console.error("No GPS fix in the newest logs.");
    process.exit(1);
}

const list = positions.messages(fix, waypoint, target);
console.log(`Fix taken ${new Date(fix.time).toISOString()}, for ${target.host}`);
list.forEach((m) => console.log(`  port ${m.port}  ${m.text}`));

if (process.argv.includes("--send")) {
    positions.transmit(target.host, list)
        .then(() => positions.record(glider, target.host, list, fix))
        .then(() => console.log("Sent. UDP gives no receipt, so check with the mapping team."))
        .catch((error) => {
            positions.record(glider, target.host, list, fix, error);
            console.error(`Not sent: ${error.message}`);
            process.exitCode = 1;
        });
}
