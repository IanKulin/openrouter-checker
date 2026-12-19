import { closeDbs, openDbs } from "./db.ts";
import logger from "./logger.ts";

// Best-effort DB close on fatal exit: checkpoints the WAL.
function closeDbsSafely() {
  try {
    closeDbs();
  } catch (err) {
    logger.error(
      `Failed to close databases on exit: ${(err as Error).message}`,
    );
  }
}

process.on("unhandledRejection", (reason) => {
  logger.error(`Unhandled rejection: ${reason}`);
  closeDbsSafely();
  process.exit(1);
});

process.on("uncaughtException", (err) => {
  logger.error(`Uncaught exception: ${err.stack ?? err.message}`);
  closeDbsSafely();
  process.exit(1);
});

// Dynamic import so a config error is logged through the handlers above.
const { config } = await import("./config.ts");
const { createApp } = await import("./app.ts");

openDbs(config.dbDir);

const SHUTDOWN_TIMEOUT_MS = 9_000;

const server = createApp(config).listen(config.port, () => {
  logger.info(`Listening on port ${config.port}`);
});

server.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EADDRINUSE") {
    logger.error(
      `Port ${config.port} is already in use. Is another instance running?`,
    );
    process.exit(1);
  }
  throw err;
});

let shuttingDown = false;

function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`${signal} received, shutting down`);
  server.close(() => {
    closeDbs();
    process.exit(0);
  });
  server.closeIdleConnections();
  setTimeout(() => {
    logger.error("Shutdown timed out, forcing exit");
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
