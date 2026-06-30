import { Request, Response } from "express";
import { VendorService } from "./vendor.service";
import { logger } from "../../config/logger";

export class VendorController {
  private vendorService = new VendorService();

  getAll = async (_req: Request, res: Response): Promise<Response> => {
    try {
      const vendors = await this.vendorService.getAll();
      return res.status(200).json(vendors);
    } catch (error) {
      logger.error("Failed to retrieve vendors:", error);
      return res.status(500).json({ message: "Internal server error", error });
    }
  };

  create = async (req: Request, res: Response): Promise<Response> => {
    const { contactEmail } = req.body;

    try {
      const existingVendor = await this.vendorService.getByEmail(contactEmail);
      if (existingVendor) {
        return res.status(400).json({ message: "Vendor with this email already exists" });
      }

      const vendor = await this.vendorService.create(req.body);
      return res.status(201).json(vendor);
    } catch (error) {
      logger.error("Failed to create vendor:", error);
      return res.status(500).json({ message: "Internal server error", error });
    }
  };

  getById = async (req: Request, res: Response): Promise<Response> => {
    const vendorId = req.params.id as unknown as number;

    try {
      const vendor = await this.vendorService.getById(vendorId);
      if (!vendor) {
        return res.status(404).json({ message: "Vendor not found" });
      }
      return res.status(200).json(vendor);
    } catch (error) {
      logger.error("Failed to get vendor by ID:", error);
      return res.status(500).json({ message: "Internal server error", error });
    }
  };

  update = async (req: Request, res: Response): Promise<Response> => {
    const vendorId = req.params.id as unknown as number;

    try {
      const vendor = await this.vendorService.getById(vendorId);
      if (!vendor) {
        return res.status(404).json({ message: "Vendor not found" });
      }

      if (req.body.contactEmail && req.body.contactEmail !== vendor.contactEmail) {
        const existing = await this.vendorService.getByEmail(req.body.contactEmail);
        if (existing) {
          return res.status(400).json({ message: "Vendor with this email already exists" });
        }
      }

      const updatedVendor = await this.vendorService.update(vendor, req.body);
      return res.status(200).json(updatedVendor);
    } catch (error) {
      logger.error("Failed to update vendor:", error);
      return res.status(500).json({ message: "Internal server error", error });
    }
  };

  delete = async (req: Request, res: Response): Promise<Response> => {
    const vendorId = req.params.id as unknown as number;

    try {
      const vendor = await this.vendorService.getById(vendorId);
      if (!vendor) {
        return res.status(404).json({ message: "Vendor not found" });
      }

      await this.vendorService.delete(vendor);
      return res.status(200).json({ message: "Vendor deleted successfully" });
    } catch (error) {
      logger.error("Failed to delete vendor:", error);
      return res.status(500).json({ message: "Internal server error", error });
    }
  };
}
