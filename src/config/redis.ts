import Redis from "ioredis";
import * as dotenv from "dotenv";

dotenv.config();

const isTest = process.env.NODE_ENV === "test";

let redisClient: Redis;

if (isTest) {
  // Use ioredis-mock during TDD runs to bypass live Redis container requirements
  const RedisMock = require("ioredis-mock");
  redisClient = new RedisMock();
} else {
  redisClient = new Redis({
    host: process.env.REDIS_HOST || "localhost",
    port: parseInt(process.env.REDIS_PORT || "6379", 10),
  });
}

export { redisClient };
