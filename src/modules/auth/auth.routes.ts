import { Router } from "express";
import { AuthController } from "./auth.controller";
import { authMiddleware } from "./auth.middleware";

const router = Router();
const controller = new AuthController();

router.post("/register", controller.register);
router.post("/login", controller.login);
router.post("/refresh", controller.refresh);
router.post("/logout", authMiddleware as any, controller.logout as any);
router.get("/me", authMiddleware as any, controller.me as any);

export const authRouter = router;
