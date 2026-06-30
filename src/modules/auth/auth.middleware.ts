import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { logger } from "../../config/logger";
import { AuthService } from "./auth.service";

export interface AuthenticatedRequest extends Request {
  user?: {
    id: number;
    email: string;
  };
}

const authService = new AuthService();

export const authMiddleware = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ message: "Access token missing or invalid" });
  }

  const token = authHeader.split(" ")[1];

  // Check if token has been blacklisted (logged out)
  if (await authService.isBlacklisted(token)) {
    return res.status(401).json({ message: "Token has been revoked" });
  }

  try {
    const secret = process.env.JWT_ACCESS_SECRET || "default_access_secret";
    const decoded = jwt.verify(token, secret) as { id: number; email: string };
    
    req.user = {
      id: decoded.id,
      email: decoded.email,
    };
    
    return next();
  } catch (error) {
    logger.warn("JWT verification failed: " + error);
    return res.status(401).json({ message: "Invalid or expired access token" });
  }
};
