import { AppDataSource } from "./config/db";
import { logger } from "./config/logger";
import { AiSummaryWorker } from "./modules/ai-summary/ai-summary-worker";

async function main() {
  logger.info("[AI-Summary] Initializing database connection...");

  if (!AppDataSource.isInitialized) {
    await AppDataSource.initialize();
  }

  logger.info("[AI-Summary] Database connected. Starting AI Summary Worker...");

  const worker = new AiSummaryWorker();
  worker.start();

  // Graceful shutdown
  const shutdown = async () => {
    logger.info("[AI-Summary] Shutdown signal received. Stopping worker...");
    await worker.stop();
    if (AppDataSource.isInitialized) {
      await AppDataSource.destroy();
    }
    logger.info("[AI-Summary] Worker stopped. Exiting.");
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  logger.error("[AI-Summary] Fatal error starting worker:", err);
  process.exit(1);
});
