const { loadConfig } = require("./config");
const sfmc = require("sfmc");
const monitor = require("./monitor");
const { queueProcessing } = require("./processing");
const alerts = require("./alerts");
const positions = require("./positions");
const {
    downloadGliderFiles
} = require("./downloadGliderFiles");

/*
 * Refresh one glider's position and re-render the status page.
 * Never throws: monitoring must not break downloading.
 */
async function refreshStatus(gliderName, config) {
    try {
        if (gliderName) {
            await monitor.updatePosition(sfmc, gliderName);
        }
    } catch (error) {
        console.error(
            `Position update failed for ${gliderName}: ` +
            `${error?.message || error}`
        );
    }
    try {
        const out = monitor.renderStatus(config);
        console.log(`Status page updated: ${out}`);
    } catch (error) {
        console.error(
            `Status page render failed: ${error?.message || error}`
        );
    }
}

/*
 * One active download worker per glider.
 */
const downloadWorkers = new Map();

/*
 * Stores the latest disconnect event received while a download
 * is already running for a glider.
 */
const pendingDisconnects = new Map();

/*
 * Prevents duplicate disconnect events from triggering the same
 * download more than once during this process lifetime.
 */
const handledConnectionIds = new Set();

function getConfiguredGliderNames(config) {
    const configuredGliders =
        config.sfmc?.gliders;

    if (Array.isArray(configuredGliders)) {
        return configuredGliders;
    }

    if (
        configuredGliders &&
        typeof configuredGliders === "object"
    ) {
        return Object.keys(configuredGliders);
    }

    throw new Error(
        "No gliders configured under sfmc.gliders."
    );
}

function formatError(error) {
    if (error instanceof Error) {
        return error.stack || error.message;
    }

    if (error === null) {
        return (
            "The SFMC operation rejected with null. " +
            "The SDK did not return a proper Error object."
        );
    }

    if (error === undefined) {
        return (
            "The SFMC operation rejected with undefined."
        );
    }

    if (typeof error === "object") {
        try {
            return JSON.stringify(error, null, 2);
        } catch {
            return String(error);
        }
    }

    return String(error);
}

function isCompletedDisconnect(event) {
    return (
        event &&
        event.active === false &&
        event.endDateTime !== null &&
        event.endDateTime !== undefined
    );
}

function rememberHandledConnection(connectionId) {
    if (
        connectionId === null ||
        connectionId === undefined
    ) {
        return;
    }

    handledConnectionIds.add(connectionId);

    /*
     * Avoid allowing the set to grow indefinitely.
     */
    if (handledConnectionIds.size > 1000) {
        const oldestConnectionId =
            handledConnectionIds.values()
                .next()
                .value;

        handledConnectionIds.delete(
            oldestConnectionId
        );
    }
}

async function handleConnectionEvent(
    gliderName,
    events,
    config
) {
    const eventList = Array.isArray(events)
        ? events
        : [events];

    for (const event of eventList) {
        if (!event) {
            console.warn(
                `Received an empty event for ${gliderName}.`
            );
            continue;
        }

        console.log();
        console.log(
            `${gliderName} connection event:`
        );
        console.log(
            JSON.stringify(event, null, 2)
        );

        try {
            monitor.recordConnection(gliderName, event);
        } catch (error) {
            console.error(`recordConnection failed: ${error.message}`);
        }

        if (event.active === true) {
            console.log(
                `${gliderName} connected. ` +
                `Connection ID: ${event.id}`
            );
            /* GPS fix may take a few seconds to land on the server. */
            setTimeout(
                () => refreshStatus(gliderName, config),
                15000
            );
            continue;
        }

        if (!isCompletedDisconnect(event)) {
            console.log(
                `Ignoring incomplete or unrecognised event ` +
                `for ${gliderName}.`
            );
            continue;
        }

        if (handledConnectionIds.has(event.id)) {
            console.log(
                `Disconnect event ${event.id} for ` +
                `${gliderName} was already handled; ` +
                "ignoring duplicate."
            );
            continue;
        }

        rememberHandledConnection(event.id);

        console.log(
            `${gliderName} disconnected at ` +
            `${event.endDateTime}.`
        );

        queueGliderDownload(
            gliderName,
            event,
            config
        );
    }
}

function queueGliderDownload(
    gliderName,
    connectionEvent,
    config
) {
    /*
     * Incremental downloads mean the latest pending disconnect
     * is sufficient. The next run checks everything since the
     * last successful cursor.
     */
    pendingDisconnects.set(
        gliderName,
        connectionEvent
    );

    if (downloadWorkers.has(gliderName)) {
        console.log(
            `A download is already running for ${gliderName}; ` +
            `connection ${connectionEvent.id} has been queued.`
        );
        return;
    }

    const worker = processDownloadQueue(
        gliderName,
        config
    )
        .catch((error) => {
            console.error(
                `Download worker failed for ${gliderName}:`
            );
            console.error(
                formatError(error)
            );
        })
        .finally(() => {
            downloadWorkers.delete(gliderName);

            /*
             * A disconnect could arrive just as the worker is
             * finishing.
             */
            if (pendingDisconnects.has(gliderName)) {
                queueGliderDownload(
                    gliderName,
                    pendingDisconnects.get(
                        gliderName
                    ),
                    config
                );
            }
        });

    downloadWorkers.set(
        gliderName,
        worker
    );
}

async function processDownloadQueue(
    gliderName,
    config
) {
    while (pendingDisconnects.has(gliderName)) {
        const connectionEvent =
            pendingDisconnects.get(gliderName);

        pendingDisconnects.delete(gliderName);

        console.log();
        console.log(
            `Starting incremental API download for ` +
            `${gliderName} after connection ` +
            `${connectionEvent.id}...`
        );

        try {
            const result =
                await downloadGliderFiles({
                    gliderName,
                    connectionEvent,
                    config,
                    trigger: "disconnect"
                });

            console.log(
                `Incremental API download completed for ` +
                `${gliderName} after connection ` +
                `${connectionEvent.id}.`
            );

            console.log(
                JSON.stringify(result, null, 2)
            );
            if (result.downloadedCount > 0) {
                queueProcessing(gliderName, config);
                await alerts.scanLogs(gliderName, config);
                await positions.scanLogs(gliderName, config);
            }
            await refreshStatus(gliderName, config);
        } catch (error) {
            await refreshStatus(gliderName, config);
            console.error(
                `Incremental API download failed for ` +
                `${gliderName} after connection ` +
                `${connectionEvent.id}:`
            );

            console.error(
                formatError(error)
            );

            /*
             * The downloader should leave the last successful
             * cursor unchanged after a genuine failure.
             */
        }
    }
}

async function runStartupDownloads(
    gliderNames,
    config
) {
    console.log();
    console.log(
        "Checking SFMC for files available since each saved cursor..."
    );

    for (const gliderName of gliderNames) {
        console.log();
        console.log(
            `Running startup download for ${gliderName}...`
        );

        try {
            const result =
                await downloadGliderFiles({
                    gliderName,
                    connectionEvent: null,
                    config,
                    trigger: "startup"
                });

            console.log(
                `Startup download completed for ${gliderName}.`
            );

            console.log(
                JSON.stringify(result, null, 2)
            );
        } catch (error) {
            console.error(
                `Startup download failed for ${gliderName}:`
            );

            console.error(
                formatError(error)
            );

            /*
             * Continue starting the listener. A future disconnect
             * or restart will retry from the unchanged cursor.
             */
        }
    }

    console.log();
    console.log(
        "Startup download checks completed."
    );
}

async function subscribeToGlider(
    gliderName,
    accessToken,
    stompClient,
    config
) {
    const gliderDetails =
        await sfmc.glider.getGliderDetails(
            accessToken,
            gliderName
        );

    const gliderId =
        gliderDetails?.data?.id;

    if (!gliderId) {
        throw new Error(
            `Could not determine the SFMC glider ID ` +
            `for ${gliderName}.`
        );
    }

    console.log(
        `Subscribing to ${gliderName} (${gliderId})`
    );

    /* live surface dialog: flag an abort as the glider reports it */
    sfmc.glider.subscribeForGliderOutputEvents(
        stompClient,
        gliderId,
        (event) => {
            alerts.feed(gliderName, event);
            positions.feed(gliderName, event);
        }
    );

    sfmc.glider.subscribeForConnectionEvents(
        stompClient,
        gliderId,
        (events) => {
            handleConnectionEvent(
                gliderName,
                events,
                config
            ).catch((error) => {
                console.error(
                    `Failed to handle connection event ` +
                    `for ${gliderName}:`
                );

                console.error(
                    formatError(error)
                );
            });
        }
    );
}

async function main() {
    const config = loadConfig();

    const gliderNames =
        getConfiguredGliderNames(config);

    console.log(
        "============================================"
    );
    console.log(
        "HYDRA RV Real-Time Glider Data Ingestion"
    );
    console.log(
        "============================================"
    );
    console.log(
        `Configured gliders: ${gliderNames.join(", ")}`
    );

    /*
     * On the first run, no saved cursor exists, so each folder
     * uses the glider's configured initialModifiedAfter value.
     *
     * On later runs, each folder resumes from its saved cursor.
     */
    await runStartupDownloads(
        gliderNames,
        config
    );

    /* Catch up on anything that arrived while we were not running. */
    for (const gliderName of gliderNames) {
        queueProcessing(gliderName, config);
        await alerts.scanLogs(gliderName, config);
        await positions.scanLogs(gliderName, config);
    }

    /*
     * Status page: first render now, then re-poll on a timer so the page
     * stays fresh even if the STOMP connection drops silently.
     */
    for (const gliderName of gliderNames) {
        await refreshStatus(gliderName, config);
    }
    /*
     * Wall-clock scheduler. Plain setInterval uses the monotonic clock,
     * which stops while the machine is suspended, so a sleep froze all
     * syncs for hours. Ticking every 30 s against Date.now() catches up
     * immediately after a resume.
     *
     * Syncs go through the per-glider queue, so they never overlap
     * event-triggered downloads.
     */
    const pollMs = (config.monitor?.pollMinutes ?? 10) * 60 * 1000;
    const syncMs = (config.download?.syncMinutes ?? 30) * 60 * 1000;
    let lastPoll = Date.now();
    let lastSync = Date.now();
    setInterval(async () => {
        const now = Date.now();
        if (now - lastSync >= syncMs) {
            lastSync = now;
            console.log(`[${new Date().toISOString()}] Scheduled sync.`);
            for (const gliderName of gliderNames) {
                queueGliderDownload(
                    gliderName,
                    { id: `timer-${now}` },
                    config
                );
            }
        }
        if (now - lastPoll >= pollMs) {
            lastPoll = now;
            for (const gliderName of gliderNames) {
                await refreshStatus(gliderName, config);
            }
        }
    }, 30 * 1000);

    const auth =
        await sfmc.accessToken.getAccessToken();

    if (!auth?.token) {
        throw new Error(
            "SFMC authentication did not return an access token."
        );
    }

    const stompClient =
        await sfmc.stompConnect.connect(
            auth.token
        );

    for (const gliderName of gliderNames) {
        await subscribeToGlider(
            gliderName,
            auth.token,
            stompClient,
            config
        );
    }

    console.log();
    console.log(
        "Listening for configured glider disconnects..."
    );
}

main().catch((error) => {
    console.error("Listener failed:");
    console.error(
        formatError(error)
    );
    process.exitCode = 1;
});
