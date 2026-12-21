require("../src/paths"); // HYDRA_HOME first, then the SDK
const sfmc = require("sfmc");

async function main() {
    const gliderName =
        process.argv[2] || "selkie";

    const folder =
        process.argv[3] || "from-glider";

    const pageNum =
        process.argv[4] !== undefined
            ? Number(process.argv[4])
            : 0;

    if (!Number.isInteger(pageNum) || pageNum < 0) {
        throw new Error(
            `Invalid page number: ${process.argv[4]}`
        );
    }

    console.log(
        `Getting SFMC folder listing:`
    );
    console.log(
        `  glider: ${gliderName}`
    );
    console.log(
        `  folder: ${folder}`
    );
    console.log(
        `  page:   ${pageNum}`
    );

    const auth =
        await sfmc.accessToken.getAccessToken();

    if (!auth?.token) {
        throw new Error(
            "SFMC authentication did not return an access token."
        );
    }

    console.log("Authenticated.");

    const result =
        await sfmc.glider.getFolderFileListing(
            auth.token,
            gliderName,
            folder,
            pageNum
        );

    console.log();
    console.log("SFMC response:");
    console.dir(result, {
        depth: null,
        colors: true
    });
}

main().catch((error) => {
    console.error();
    console.error(
        "Folder listing request failed:"
    );

    if (error instanceof Error) {
        console.error(
            error.stack || error.message
        );
    } else {
        console.error(error);
    }

    process.exitCode = 1;
});