/* Send a test alert: HYDRA_HOME=... node scripts/testAlert.js */
const { send } = require("../src/alerts");

send("hydra-glider test message: abort alerts are set up.")
    .then((names) => console.log(`Sent by: ${names.join(", ")}.`))
    .catch((error) => {
        console.error(`Not sent: ${error.message}`);
        process.exitCode = 1;
    });
