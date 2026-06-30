import app from "./app";
import { AppDataSource } from "./config/db";
import { logger } from "./config/logger";

const PORT = process.env.PORT || 3000;

AppDataSource.initialize()
  .then(() => {
    logger.info("Database connection has been established successfully.");
    app.listen(PORT, () => {
      logger.info(`Server is running at http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    logger.error("Error during Data Source initialization: " + err);
  });
