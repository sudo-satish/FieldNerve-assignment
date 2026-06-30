import request from "supertest";
import app from "../../../app";
import { AppDataSource } from "../../../config/db";
import { User } from "../user.entity";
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

describe("User CRUD API", () => {
  describe("POST /users", () => {
    it("should successfully create a new user", async () => {
      const newUser = {
        name: "John Doe",
        email: "john.doe@example.com",
      };

      const response = await request(app)
        .post("/users")
        .send(newUser);

      expect(response.status).toBe(201);
      expect(response.body).toHaveProperty("id");
      expect(response.body.name).toBe(newUser.name);
      expect(response.body.email).toBe(newUser.email);

      // Verify in DB
      const userRepository = AppDataSource.getRepository(User);
      const userInDb = await userRepository.findOneBy({ email: newUser.email });
      expect(userInDb).not.toBeNull();
      expect(userInDb?.name).toBe(newUser.name);
    });

    it("should return 400 if name or email is missing", async () => {
      const response = await request(app)
        .post("/users")
        .send({ name: "John Doe" }); // missing email

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("Validation failed");
      expect(response.body.errors).toContainEqual({
        field: "email",
        message: "Email is required",
      });
    });

    it("should return 400 if user email already exists", async () => {
      const existingUser = new User();
      existingUser.name = "Jane Doe";
      existingUser.email = "jane.doe@example.com";
      existingUser.password = "password123";
      await AppDataSource.getRepository(User).save(existingUser);

      const response = await request(app)
        .post("/users")
        .send({
          name: "Jane Doe Copy",
          email: "jane.doe@example.com",
        });

      expect(response.status).toBe(400);
      expect(response.body.message).toContain("already exists");
    });
  });

  describe("GET /users", () => {
    it("should retrieve all users", async () => {
      const userRepository = AppDataSource.getRepository(User);
      const user1 = userRepository.create({ name: "User One", email: "user1@example.com", password: "password123" });
      const user2 = userRepository.create({ name: "User Two", email: "user2@example.com", password: "password123" });
      await userRepository.save([user1, user2]);

      const response = await request(app).get("/users");

      expect(response.status).toBe(200);
      expect(response.body.length).toBe(2);
      expect(response.body[0].email).toBe("user1@example.com");
      expect(response.body[1].email).toBe("user2@example.com");
    });
  });

  describe("GET /users/:id", () => {
    it("should retrieve a user by ID", async () => {
      const userRepository = AppDataSource.getRepository(User);
      const user = await userRepository.save(
        userRepository.create({ name: "Single User", email: "single@example.com", password: "password123" })
      );

      const response = await request(app).get(`/users/${user.id}`);

      expect(response.status).toBe(200);
      expect(response.body.name).toBe("Single User");
      expect(response.body.email).toBe("single@example.com");
    });

    it("should return 404 if user does not exist", async () => {
      const response = await request(app).get("/users/9999");
      expect(response.status).toBe(404);
      expect(response.body.message).toBe("User not found");
    });

    it("should return 400 and fail validation if ID is not numeric", async () => {
      const response = await request(app).get("/users/abc");
      expect(response.status).toBe(400);
      expect(response.body.message).toBe("Validation failed");
      expect(response.body.errors).toContainEqual({
        field: "id",
        message: "Invalid user ID",
      });
    });
  });

  describe("DELETE /users/:id", () => {
    it("should delete an existing user", async () => {
      const userRepository = AppDataSource.getRepository(User);
      const user = await userRepository.save(
        userRepository.create({ name: "To Delete", email: "delete@example.com", password: "password123" })
      );

      const response = await request(app).delete(`/users/${user.id}`);

      expect(response.status).toBe(200);
      expect(response.body.message).toBe("User deleted successfully");

      const deletedUser = await userRepository.findOneBy({ id: user.id });
      expect(deletedUser).toBeNull();
    });

    it("should return 404 if user to delete does not exist", async () => {
      const response = await request(app).delete("/users/9999");
      expect(response.status).toBe(404);
    });

    it("should return 400 and fail validation if ID is not numeric", async () => {
      const response = await request(app).delete("/users/abc");
      expect(response.status).toBe(400);
      expect(response.body.message).toBe("Validation failed");
      expect(response.body.errors).toContainEqual({
        field: "id",
        message: "Invalid user ID",
      });
    });
  });
});
