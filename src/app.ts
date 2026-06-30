import express, { Request, Response } from "express";
import { AppDataSource } from "./config/db";
import { User } from "./entity/User";
import { logger } from "./config/logger";

const app = express();

app.use(express.json());

// Request logging middleware
app.use((req: Request, res: Response, next) => {
  const start = Date.now();
  res.on("finish", () => {
    const duration = Date.now() - start;
    logger.info(`${req.method} ${req.originalUrl} ${res.statusCode} - ${duration}ms`);
  });
  next();
});

// Health Check Endpoint
app.get("/health", (_req: Request, res: Response) => {
  return res.status(200).json({ status: "ok" });
});

// GET /users - Get all users
app.get("/users", async (_req: Request, res: Response) => {
  try {
    const userRepository = AppDataSource.getRepository(User);
    const users = await userRepository.find();
    return res.status(200).json(users);
  } catch (error) {
    logger.error("Failed to retrieve users:", error);
    return res.status(500).json({ message: "Internal server error", error });
  }
});

// POST /users - Create a new user (TDD verification endpoint)
app.post("/users", async (req: Request, res: Response) => {
  const { name, email } = req.body;
  
  if (!name || !email) {
    return res.status(400).json({ message: "Name and email are required" });
  }

  try {
    const userRepository = AppDataSource.getRepository(User);
    
    // Check if user already exists
    const existingUser = await userRepository.findOneBy({ email });
    if (existingUser) {
      return res.status(400).json({ message: "User with this email already exists" });
    }

    const user = new User();
    user.name = name;
    user.email = email;

    await userRepository.save(user);
    return res.status(201).json(user);
  } catch (error) {
    logger.error("Failed to create user:", error);
    return res.status(500).json({ message: "Internal server error", error });
  }
});

// GET /users/:id - Get user by ID
app.get("/users/:id", async (req: Request, res: Response) => {
  const userId = parseInt(req.params.id, 10);
  if (isNaN(userId)) {
    return res.status(400).json({ message: "Invalid user ID" });
  }

  try {
    const userRepository = AppDataSource.getRepository(User);
    const user = await userRepository.findOneBy({ id: userId });
    
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    
    return res.status(200).json(user);
  } catch (error) {
    logger.error("Failed to get user by ID:", error);
    return res.status(500).json({ message: "Internal server error", error });
  }
});

// DELETE /users/:id - Delete a user
app.delete("/users/:id", async (req: Request, res: Response) => {
  const userId = parseInt(req.params.id, 10);
  if (isNaN(userId)) {
    return res.status(400).json({ message: "Invalid user ID" });
  }

  try {
    const userRepository = AppDataSource.getRepository(User);
    const user = await userRepository.findOneBy({ id: userId });
    
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    
    await userRepository.remove(user);
    return res.status(200).json({ message: "User deleted successfully" });
  } catch (error) {
    logger.error("Failed to delete user:", error);
    return res.status(500).json({ message: "Internal server error", error });
  }
});

export default app;
