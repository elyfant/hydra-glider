async function syncGlider(gliderName, connectionEvent) {
    console.log("SYNC TRIGGERED");

    console.log(
        JSON.stringify(
            {
                gliderName,
                connectionId: connectionEvent.id,
                gliderDeploymentId: connectionEvent.gliderDeploymentId,
                connectionStartDateTime: connectionEvent.startDateTime,
                connectionEndDateTime: connectionEvent.endDateTime,
                logFilePath: connectionEvent.logFilePath
            },
            null,
            2
        )
    );

    // The real rsync or API transfer will be added here.
}

module.exports = {
    syncGlider
};
