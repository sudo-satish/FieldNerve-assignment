import { Request, Response } from "express";
import { UserService } from "./user.service";
import { logger } from "../../config/logger";

export class UserController {
  private userService = new UserService();

  getAll = async (_req: Request, res: Response): Promise<Response> => {
    try {
      const users = await this.userService.getAll();
      return res.status(200).json(users);
    } catch (error) {
      logger.error("Failed to retrieve users:", error);
      return res.status(500).json({ message: "Internal server error", error });
    }
  };

  create = async (req: Request, res: Response): Promise<Response> => {
    const { name, email, password } = req.body;
    if (!name || !email) {
      return res.status(400).json({ message: "Name and email are required" });
    }

    try {
      const existingUser = await this.userService.getByEmail(email);
      if (existingUser) {
        return res.status(400).json({ message: "User with this email already exists" });
      }

      const user = await this.userService.create(name, email, password);
      return res.status(201).json(user);
    } catch (error) {
      logger.error("Failed to create user:", error);
      return res.status(500).json({ message: "Internal server error", error });
    }
  };

  getById = async (req: Request, res: Response): Promise<Response> => {
    const userId = parseInt(req.params.id, 10);
    if (isNaN(userId)) {
      return res.status(400).json({ message: "Invalid user ID" });
    }

    try {
      const user = await this.userService.getById(userId);
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }
      return res.status(200).json(user);
    } catch (error) {
      logger.error("Failed to get user by ID:", error);
      return res.status(500).json({ message: "Internal server error", error });
    }
  };

  delete = async (req: Request, res: Response): Promise<Response> => {
    const userId = parseInt(req.params.id, 10);
    if (isNaN(userId)) {
      return res.status(400).json({ message: "Invalid user ID" });
    }

    try {
      const user = await this.userService.getById(userId);
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }

      await this.userService.delete(user);
      return res.status(200).json({ message: "User deleted successfully" });
    } catch (error) {
      logger.error("Failed to delete user:", error);
      return res.status(500).json({ message: "Internal server error", error });
    }
  };
}
