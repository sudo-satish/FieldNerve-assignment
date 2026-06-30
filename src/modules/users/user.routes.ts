import { Router } from "express";
import { UserController } from "./user.controller";
import { validate } from "../../middleware/validate.middleware";
import { createUserSchema, userIdParamSchema } from "./user.validation";

const router = Router();
const controller = new UserController();

router.get("/", controller.getAll);
router.post("/", validate(createUserSchema), controller.create);
router.get("/:id", validate(userIdParamSchema), controller.getById);
router.delete("/:id", validate(userIdParamSchema), controller.delete);

export const userRouter = router;
