import { AppDataSource } from "./config/db";
import { logger } from "./config/logger";
import { RecommendationWorker } from "./modules/work-requirements/recommendation-worker";

async function main() {
  logger.info("Initializing worker database connection...");

  if (!AppDataSource.isInitialized) {
    await AppDataSource.initialize();
  }

  logger.info("Database connection established. Starting worker...");

  const worker = new RecommendationWorker();
  worker.start();

  // Graceful shutdown helpers
  const shutdown = async () => {
    logger.info("Shutdown signal received. Stopping worker...");
    await worker.stop();
    if (AppDataSource.isInitialized) {
      await AppDataSource.destroy();
    }
    logger.info("Worker stopped successfully. Exiting.");
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  logger.error("Fatal error starting worker:", err);
  process.exit(1);
});
