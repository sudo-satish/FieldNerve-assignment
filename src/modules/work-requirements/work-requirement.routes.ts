import { Router } from "express";
import { WorkRequirementController } from "./work-requirement.controller";
import { validate } from "../../middleware/validate.middleware";
import {
  createWorkRequirementSchema,
  updateWorkRequirementSchema,
  workRequirementIdParamSchema,
} from "./work-requirement.validation";

const router = Router();
const controller = new WorkRequirementController();

router.get("/", controller.getAll);
router.post("/", validate(createWorkRequirementSchema), controller.create);
router.get("/:id", validate(workRequirementIdParamSchema), controller.getById);
router.patch("/:id", validate(workRequirementIdParamSchema), validate(updateWorkRequirementSchema), controller.update);
router.delete("/:id", validate(workRequirementIdParamSchema), controller.delete);

// Recommendation Jobs
router.post("/:id/recommendations", validate(workRequirementIdParamSchema), controller.triggerRecommendations);
router.get("/:id/recommendations", validate(workRequirementIdParamSchema), controller.getRecommendations);

export const workRequirementRouter = router;
