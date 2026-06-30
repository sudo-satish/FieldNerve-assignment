import { Request, Response } from "express";
import { AuthService } from "./auth.service";
import { UserService } from "../users/user.service";
import { logger } from "../../config/logger";
import { AuthenticatedRequest } from "./auth.middleware";

export class AuthController {
  private authService = new AuthService();
  private userService = new UserService();

  register = async (req: Request, res: Response): Promise<Response> => {
    const { name, email, password } = req.body;
    if (!name || !email || !password) {
      return res.status(400).json({ message: "Name, email, and password are required" });
    }

    try {
      const user = await this.authService.register(name, email, password);
      return res.status(201).json(user);
    } catch (error: any) {
      logger.error("Registration failed: " + error);
      if (error.code === "23505" || error.message?.includes("unique constraint")) {
        return res.status(400).json({ message: "User with this email already exists" });
      }
      return res.status(500).json({ message: "Internal server error" });
    }
  };

  login = async (req: Request, res: Response): Promise<Response> => {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ message: "Email and password are required" });
    }

    try {
      const result = await this.authService.login(email, password);
      if (!result) {
        return res.status(401).json({ message: "Invalid email or password" });
      }
      return res.status(200).json(result);
    } catch (error) {
      logger.error("Login failed: " + error);
      return res.status(500).json({ message: "Internal server error" });
    }
  };

  refresh = async (req: Request, res: Response): Promise<Response> => {
    const { refreshToken } = req.body;
    if (!refreshToken) {
      return res.status(400).json({ message: "Refresh token is required" });
    }

    try {
      const accessToken = await this.authService.refresh(refreshToken);
      if (!accessToken) {
        return res.status(401).json({ message: "Invalid or expired refresh token" });
      }
      return res.status(200).json({ accessToken });
    } catch (error) {
      logger.error("Token refresh failed: " + error);
      return res.status(500).json({ message: "Internal server error" });
    }
  };

  logout = async (req: AuthenticatedRequest, res: Response): Promise<Response> => {
    const authHeader = req.headers.authorization;
    const { refreshToken } = req.body;
    const accessToken = authHeader ? authHeader.split(" ")[1] : undefined;

    try {
      await this.authService.logout(accessToken, refreshToken);
      return res.status(200).json({ message: "Logged out successfully" });
    } catch (error) {
      logger.error("Logout failed: " + error);
      return res.status(500).json({ message: "Internal server error" });
    }
  };

  me = async (req: AuthenticatedRequest, res: Response): Promise<Response> => {
    if (!req.user) {
      return res.status(401).json({ message: "Unauthorized" });
    }
    
    try {
      const user = await this.userService.getById(req.user.id);
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }
      return res.status(200).json(user);
    } catch (error) {
      logger.error("Failed to retrieve profile: " + error);
      return res.status(500).json({ message: "Internal server error" });
    }
  };
}
