import { Router } from "express";
import { VendorController } from "./vendor.controller";
import { validate } from "../../middleware/validate.middleware";
import { createVendorSchema, updateVendorSchema, vendorIdParamSchema } from "./vendor.validation";

const router = Router();
const controller = new VendorController();

router.get("/", controller.getAll);
router.post("/", validate(createVendorSchema), controller.create);
router.get("/:id", validate(vendorIdParamSchema), controller.getById);
router.patch("/:id", validate(vendorIdParamSchema), validate(updateVendorSchema), controller.update);
router.delete("/:id", validate(vendorIdParamSchema), controller.delete);

export const vendorRouter = router;
