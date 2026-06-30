import { Router } from "express";
import { AuthController } from "./auth.controller";
import { authMiddleware } from "./auth.middleware";
import { validate } from "../../middleware/validate.middleware";
import { registerSchema, loginSchema, refreshSchema } from "./auth.validation";

const router = Router();
const controller = new AuthController();

router.post("/register", validate(registerSchema), controller.register);
router.post("/login", validate(loginSchema), controller.login);
router.post("/refresh", validate(refreshSchema), controller.refresh);
router.post("/logout", authMiddleware as any, controller.logout as any);
router.get("/me", authMiddleware as any, controller.me as any);

export const authRouter = router;
