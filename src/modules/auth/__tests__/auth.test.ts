import request from "supertest";
import app from "../../../app";
import { AppDataSource } from "../../../config/db";
import { User } from "../../users/user.entity";
import { Client } from "pg";

beforeAll(async () => {
  // Check and create test database automatically if not present
  const pgClient = new Client({
    host: process.env.DB_HOST || "localhost",
    port: parseInt(process.env.DB_PORT || "5432", 10),
    user: process.env.DB_USER || "nerveuser",
    password: process.env.DB_PASSWORD || "nervepassword",
    database: "postgres",
  });

  await pgClient.connect();
  try {
    const res = await pgClient.query("SELECT 1 FROM pg_database WHERE datname = 'nervedb_test'");
    if (res.rowCount === 0) {
      await pgClient.query("CREATE DATABASE nervedb_test");
    }
  } catch (err) {
    console.error("Failed to ensure test database exists:", err);
  } finally {
    await pgClient.end();
  }

  // Initialize the database connection before running tests
  if (!AppDataSource.isInitialized) {
    await AppDataSource.initialize();
  }
});

beforeEach(async () => {
  // Clear the user table between tests to ensure test isolation
  const userRepository = AppDataSource.getRepository(User);
  await userRepository.clear();
});

afterAll(async () => {
  // Close database connection after all tests complete
  if (AppDataSource.isInitialized) {
    await AppDataSource.destroy();
  }
});

describe("Auth Flow API", () => {
  const testUser = {
    name: "Auth Test User",
    email: "authtest@example.com",
    password: "securepassword123",
  };

  describe("POST /auth/register", () => {
    it("should successfully register a new user", async () => {
      const response = await request(app)
        .post("/auth/register")
        .send(testUser);

      expect(response.status).toBe(201);
      expect(response.body).toHaveProperty("id");
      expect(response.body.name).toBe(testUser.name);
      expect(response.body.email).toBe(testUser.email);
      expect(response.body).not.toHaveProperty("password"); // Password should be hidden
    });

    it("should return 400 if user email already exists", async () => {
      // Register once
      await request(app).post("/auth/register").send(testUser);

      // Register second time
      const response = await request(app)
        .post("/auth/register")
        .send(testUser);

      expect(response.status).toBe(400);
      expect(response.body.message).toContain("already exists");
    });

    it("should return 400 and fail validation if password is too short", async () => {
      const response = await request(app)
        .post("/auth/register")
        .send({
          name: "Short Pwd",
          email: "shortpwd@example.com",
          password: "123",
        });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("Validation failed");
      expect(response.body.errors).toContainEqual({
        field: "password",
        message: "Password must be at least 6 characters",
      });
    });

    it("should return 400 and fail validation if email format is invalid", async () => {
      const response = await request(app)
        .post("/auth/register")
        .send({
          name: "Invalid Email",
          email: "invalid-email-format",
          password: "securepassword123",
        });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("Validation failed");
      expect(response.body.errors).toContainEqual({
        field: "email",
        message: "Invalid email format",
      });
    });
  });

  describe("POST /auth/login", () => {
    beforeEach(async () => {
      // Register user
      await request(app).post("/auth/register").send(testUser);
    });

    it("should login successfully and return access and refresh tokens", async () => {
      const response = await request(app)
        .post("/auth/login")
        .send({
          email: testUser.email,
          password: testUser.password,
        });

      expect(response.status).toBe(200);
      expect(response.body).toHaveProperty("accessToken");
      expect(response.body).toHaveProperty("refreshToken");
      expect(response.body.user.email).toBe(testUser.email);
    });

    it("should fail to login with incorrect credentials", async () => {
      const response = await request(app)
        .post("/auth/login")
        .send({
          email: testUser.email,
          password: "wrongpassword",
        });

      expect(response.status).toBe(401);
      expect(response.body.message).toContain("Invalid email or password");
    });
  });

  describe("GET /auth/me (Protected Route)", () => {
    let accessToken: string;

    beforeEach(async () => {
      await request(app).post("/auth/register").send(testUser);
      const loginRes = await request(app)
        .post("/auth/login")
        .send({ email: testUser.email, password: testUser.password });
      accessToken = loginRes.body.accessToken;
    });

    it("should access profile successfully using bearer token", async () => {
      const response = await request(app)
        .get("/auth/me")
        .set("Authorization", `Bearer ${accessToken}`);

      expect(response.status).toBe(200);
      expect(response.body.email).toBe(testUser.email);
    });

    it("should fail to access profile with invalid token", async () => {
      const response = await request(app)
        .get("/auth/me")
        .set("Authorization", `Bearer invalidtokenhere`);

      expect(response.status).toBe(401);
    });

    it("should fail to access profile without token", async () => {
      const response = await request(app).get("/auth/me");
      expect(response.status).toBe(401);
    });
  });

  describe("POST /auth/refresh", () => {
    let refreshToken: string;

    beforeEach(async () => {
      await request(app).post("/auth/register").send(testUser);
      const loginRes = await request(app)
        .post("/auth/login")
        .send({ email: testUser.email, password: testUser.password });
      refreshToken = loginRes.body.refreshToken;
    });

    it("should refresh access token successfully using valid refresh token", async () => {
      const response = await request(app)
        .post("/auth/refresh")
        .send({ refreshToken });

      expect(response.status).toBe(200);
      expect(response.body).toHaveProperty("accessToken");
    });

    it("should fail to refresh access token with invalid refresh token", async () => {
      const response = await request(app)
        .post("/auth/refresh")
        .send({ refreshToken: "invalidrefreshtoken" });

      expect(response.status).toBe(401);
    });
  });

  describe("POST /auth/logout (Revocation)", () => {
    let accessToken: string;
    let refreshToken: string;

    beforeEach(async () => {
      await request(app).post("/auth/register").send(testUser);
      const loginRes = await request(app)
        .post("/auth/login")
        .send({ email: testUser.email, password: testUser.password });
      accessToken = loginRes.body.accessToken;
      refreshToken = loginRes.body.refreshToken;
    });

    it("should successfully logout and blacklist tokens", async () => {
      // Perform logout
      const logoutResponse = await request(app)
        .post("/auth/logout")
        .set("Authorization", `Bearer ${accessToken}`)
        .send({ refreshToken });

      expect(logoutResponse.status).toBe(200);
      expect(logoutResponse.body.message).toContain("Logged out successfully");

      // Verify access token is revoked (fails to hit GET /auth/me)
      const profileResponse = await request(app)
        .get("/auth/me")
        .set("Authorization", `Bearer ${accessToken}`);
      expect(profileResponse.status).toBe(401);

      // Verify refresh token is blacklisted (fails to refresh)
      const refreshResponse = await request(app)
        .post("/auth/refresh")
        .send({ refreshToken });
      expect(refreshResponse.status).toBe(401);
    });
  });
});
