import { Router } from "express";
import { VendorController } from "./vendor.controller";
import { VendorDocumentController } from "./vendor-document.controller";
import { validate } from "../../middleware/validate.middleware";
import { createVendorSchema, updateVendorSchema, vendorIdParamSchema } from "./vendor.validation";
import { createDocumentSchema, updateDocumentSchema as updateDocSchema, vendorDocumentIdParamSchema } from "./vendor-document.validation";

const router = Router();
const controller = new VendorController();
const docController = new VendorDocumentController();

// Vendor core CRUD
router.get("/", controller.getAll);
router.post("/", validate(createVendorSchema), controller.create);
router.get("/:id", validate(vendorIdParamSchema), controller.getById);
router.patch("/:id", validate(vendorIdParamSchema), validate(updateVendorSchema), controller.update);
router.delete("/:id", validate(vendorIdParamSchema), controller.delete);

// Vendor Documents nested CRUD
router.get("/:vendorId/documents", validate(vendorDocumentIdParamSchema), docController.getAll);
router.post("/:vendorId/documents", validate(vendorDocumentIdParamSchema), validate(createDocumentSchema), docController.create);
router.get("/:vendorId/documents/:id", validate(vendorDocumentIdParamSchema), docController.getById);
router.patch("/:vendorId/documents/:id", validate(vendorDocumentIdParamSchema), validate(updateDocSchema), docController.update);
router.delete("/:vendorId/documents/:id", validate(vendorDocumentIdParamSchema), docController.delete);

export const vendorRouter = router;
