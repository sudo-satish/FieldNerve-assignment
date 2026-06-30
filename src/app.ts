import express from "express";
import { logger } from "./config/logger";
import { userRouter } from "./modules/users/user.routes";
import { healthRouter } from "./modules/health/health.routes";
import { authRouter } from "./modules/auth/auth.routes";
import { vendorRouter } from "./modules/vendors/vendor.routes";
import { workRequirementRouter } from "./modules/work-requirements/work-requirement.routes";

const app = express();

app.use(express.json());

// Request logging middleware
app.use((req, res, next) => {
  const start = Date.now();
  res.on("finish", () => {
    const duration = Date.now() - start;
    logger.info(`${req.method} ${req.originalUrl} ${res.statusCode} - ${duration}ms`);
  });
  next();
});

// Mount module routes
app.use("/health", healthRouter);
app.use("/users", userRouter);
app.use("/auth", authRouter);
app.use("/vendors", vendorRouter);
app.use("/work-requirements", workRequirementRouter);

export default app;
