import { Request, Response } from "express";
import { VendorDocumentService } from "./vendor-document.service";
import { VendorService } from "./vendor.service";
import { logger } from "../../config/logger";

export class VendorDocumentController {
  private docService = new VendorDocumentService();
  private vendorService = new VendorService();

  getAll = async (req: Request, res: Response): Promise<Response> => {
    const vendorId = req.params.vendorId as unknown as number;

    try {
      const vendor = await this.vendorService.getById(vendorId);
      if (!vendor) {
        return res.status(404).json({ message: "Vendor not found" });
      }

      const docs = await this.docService.getAllByVendorId(vendorId);
      return res.status(200).json(docs);
    } catch (error) {
      logger.error("Failed to retrieve vendor documents:", error);
      return res.status(500).json({ message: "Internal server error", error });
    }
  };

  create = async (req: Request, res: Response): Promise<Response> => {
    const vendorId = req.params.vendorId as unknown as number;

    try {
      const vendor = await this.vendorService.getById(vendorId);
      if (!vendor) {
        return res.status(404).json({ message: "Vendor not found" });
      }

      const doc = await this.docService.create(vendorId, req.body);
      return res.status(201).json(doc);
    } catch (error) {
      logger.error("Failed to create vendor document:", error);
      return res.status(500).json({ message: "Internal server error", error });
    }
  };

  getById = async (req: Request, res: Response): Promise<Response> => {
    const vendorId = req.params.vendorId as unknown as number;
    const docId = req.params.id as unknown as number;

    try {
      const vendor = await this.vendorService.getById(vendorId);
      if (!vendor) {
        return res.status(404).json({ message: "Vendor not found" });
      }

      const doc = await this.docService.getById(docId);
      if (!doc || doc.vendorId !== vendorId) {
        return res.status(404).json({ message: "Document not found" });
      }

      return res.status(200).json(doc);
    } catch (error) {
      logger.error("Failed to retrieve vendor document:", error);
      return res.status(500).json({ message: "Internal server error", error });
    }
  };

  update = async (req: Request, res: Response): Promise<Response> => {
    const vendorId = req.params.vendorId as unknown as number;
    const docId = req.params.id as unknown as number;

    try {
      const vendor = await this.vendorService.getById(vendorId);
      if (!vendor) {
        return res.status(404).json({ message: "Vendor not found" });
      }

      const doc = await this.docService.getById(docId);
      if (!doc || doc.vendorId !== vendorId) {
        return res.status(404).json({ message: "Document not found" });
      }

      const updatedDoc = await this.docService.update(doc, req.body);
      return res.status(200).json(updatedDoc);
    } catch (error) {
      logger.error("Failed to update vendor document:", error);
      return res.status(500).json({ message: "Internal server error", error });
    }
  };

  delete = async (req: Request, res: Response): Promise<Response> => {
    const vendorId = req.params.vendorId as unknown as number;
    const docId = req.params.id as unknown as number;

    try {
      const vendor = await this.vendorService.getById(vendorId);
      if (!vendor) {
        return res.status(404).json({ message: "Vendor not found" });
      }

      const doc = await this.docService.getById(docId);
      if (!doc || doc.vendorId !== vendorId) {
        return res.status(404).json({ message: "Document not found" });
      }

      await this.docService.delete(doc);
      return res.status(200).json({ message: "Document deleted successfully" });
    } catch (error) {
      logger.error("Failed to delete vendor document:", error);
      return res.status(500).json({ message: "Internal server error", error });
    }
  };
}
