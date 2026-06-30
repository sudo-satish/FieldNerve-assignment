import "reflect-metadata";
import { DataSource } from "typeorm";
import { User } from "../modules/users/user.entity";
import { Vendor } from "../modules/vendors/vendor.entity";
import { VendorDocument } from "../modules/vendors/vendor-document.entity";
import { WorkRequirement } from "../modules/work-requirements/work-requirement.entity";
import { RecommendationJob } from "../modules/work-requirements/recommendation-job.entity";
import { AiSummaryEvent } from "../modules/ai-summary/ai-summary-event.entity";
import * as dotenv from "dotenv";

dotenv.config();

const isTest = process.env.NODE_ENV === "test";

export const AppDataSource = new DataSource({
  type: "postgres",
  host: process.env.DB_HOST || "localhost",
  port: parseInt(process.env.DB_PORT || "5432", 10),
  username: process.env.DB_USER || "nerveuser",
  password: process.env.DB_PASSWORD || "nervepassword",
  database: isTest ? "nervedb_test" : (process.env.DB_NAME || "nervedb"),
  synchronize: true, // Auto-create/sync table schema. Suitable for development/TDD.
  logging: false,
  entities: [User, Vendor, VendorDocument, WorkRequirement, RecommendationJob, AiSummaryEvent],
  migrations: [],
  subscribers: [],
});
