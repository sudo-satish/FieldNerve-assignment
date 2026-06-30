import { Router } from "express";
import { UserController } from "./user.controller";

const router = Router();
const controller = new UserController();

router.get("/", controller.getAll);
router.post("/", controller.create);
router.get("/:id", controller.getById);
router.delete("/:id", controller.delete);

export const userRouter = router;
