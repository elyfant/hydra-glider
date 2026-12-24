/* Send a test Signal message: HYDRA_HOME=... node scripts/testAlert.js */
const { send } = require("../src/alerts");

send("hydra-glider test message: abort alerts are set up.")
    .then(() => console.log("Sent."))
    .catch((error) => {
        console.error(`Not sent: ${error.message}`);
        process.exitCode = 1;
    });
