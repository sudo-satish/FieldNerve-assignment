import { Request, Response } from "express";
import { WorkRequirementService } from "./work-requirement.service";
import { logger } from "../../config/logger";

export class WorkRequirementController {
  private service = new WorkRequirementService();

  getAll = async (_req: Request, res: Response): Promise<Response> => {
    try {
      const requirements = await this.service.getAll();
      return res.status(200).json(requirements);
    } catch (error) {
      logger.error("Failed to retrieve work requirements:", error);
      return res.status(500).json({ message: "Internal server error", error });
    }
  };

  create = async (req: Request, res: Response): Promise<Response> => {
    try {
      const requirement = await this.service.create(req.body);
      return res.status(201).json(requirement);
    } catch (error) {
      logger.error("Failed to create work requirement:", error);
      return res.status(500).json({ message: "Internal server error", error });
    }
  };

  getById = async (req: Request, res: Response): Promise<Response> => {
    const id = req.params.id as unknown as number;
    try {
      const requirement = await this.service.getById(id);
      if (!requirement) {
        return res.status(404).json({ message: "Work requirement not found" });
      }
      return res.status(200).json(requirement);
    } catch (error) {
      logger.error("Failed to retrieve work requirement:", error);
      return res.status(500).json({ message: "Internal server error", error });
    }
  };

  update = async (req: Request, res: Response): Promise<Response> => {
    const id = req.params.id as unknown as number;
    try {
      const requirement = await this.service.getById(id);
      if (!requirement) {
        return res.status(404).json({ message: "Work requirement not found" });
      }
      const updated = await this.service.update(requirement, req.body);
      return res.status(200).json(updated);
    } catch (error) {
      logger.error("Failed to update work requirement:", error);
      return res.status(500).json({ message: "Internal server error", error });
    }
  };

  delete = async (req: Request, res: Response): Promise<Response> => {
    const id = req.params.id as unknown as number;
    try {
      const requirement = await this.service.getById(id);
      if (!requirement) {
        return res.status(404).json({ message: "Work requirement not found" });
      }
      await this.service.delete(requirement);
      return res.status(200).json({ message: "Work requirement deleted successfully" });
    } catch (error) {
      logger.error("Failed to delete work requirement:", error);
      return res.status(500).json({ message: "Internal server error", error });
    }
  };

  triggerRecommendations = async (req: Request, res: Response): Promise<Response> => {
    const id = req.params.id as unknown as number;
    try {
      const requirement = await this.service.getById(id);
      if (!requirement) {
        return res.status(404).json({ message: "Work requirement not found" });
      }

      const job = await this.service.triggerRecommendationJob(id);
      return res.status(202).json({
        message: "Vendor recommendation job enqueued",
        job,
      });
    } catch (error) {
      logger.error("Failed to trigger vendor recommendations:", error);
      return res.status(500).json({ message: "Internal server error", error });
    }
  };

  getRecommendations = async (req: Request, res: Response): Promise<Response> => {
    const id = req.params.id as unknown as number;
    try {
      const requirement = await this.service.getById(id);
      if (!requirement) {
        return res.status(404).json({ message: "Work requirement not found" });
      }

      const job = await this.service.getLatestRecommendationJob(id);
      if (!job) {
        return res.status(404).json({
          message: "No recommendation job has been triggered for this work requirement yet",
        });
      }

      return res.status(200).json({
        status: job.status,
        jobId: job.id,
        attempts: job.attempts,
        error: job.error,
        results: job.results || [],
      });
    } catch (error) {
      logger.error("Failed to retrieve vendor recommendations:", error);
      return res.status(500).json({ message: "Internal server error", error });
    }
  };
}
