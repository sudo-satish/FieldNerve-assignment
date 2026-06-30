import { AppDataSource } from "../../config/db";
import { WorkRequirement } from "./work-requirement.entity";
import { RecommendationJob } from "./recommendation-job.entity";
import { RecommendationQueueService } from "./recommendation-queue.service";
import { Vendor } from "../vendors/vendor.entity";

export interface RecommendationBreakdown {
  ratingScore: number;
  locationScore: number;
  documentScore: number;
  budgetScore: number;
  weightsApplied: {
    rating: number;
    location: number;
    documents: number;
    budget: number;
  };
  explanation: string;
}

export interface VendorRecommendation {
  vendor: Omit<Vendor, "documents">;
  score: number;
  breakdown: RecommendationBreakdown;
}

export class WorkRequirementService {
  private requirementRepository = AppDataSource.getRepository(WorkRequirement);
  private jobRepository = AppDataSource.getRepository(RecommendationJob);
  private queueService = new RecommendationQueueService();

  async getAll(): Promise<WorkRequirement[]> {
    return this.requirementRepository.find();
  }

  async getById(id: number): Promise<WorkRequirement | null> {
    return this.requirementRepository.findOneBy({ id });
  }

  async create(data: Partial<WorkRequirement>): Promise<WorkRequirement> {
    const requirement = this.requirementRepository.create(data);
    return this.requirementRepository.save(requirement);
  }

  async update(requirement: WorkRequirement, data: Partial<WorkRequirement>): Promise<WorkRequirement> {
    this.requirementRepository.merge(requirement, data);
    return this.requirementRepository.save(requirement);
  }

  async delete(requirement: WorkRequirement): Promise<WorkRequirement> {
    return this.requirementRepository.remove(requirement);
  }

  async getLatestRecommendationJob(workRequirementId: number): Promise<RecommendationJob | null> {
    return this.jobRepository.findOne({
      where: { workRequirementId },
      order: { createdAt: "DESC" },
    });
  }

  async triggerRecommendationJob(workRequirementId: number): Promise<RecommendationJob> {
    const requirement = await this.requirementRepository.findOneBy({ id: workRequirementId });
    if (!requirement) {
      throw new Error(`Work requirement ${workRequirementId} not found`);
    }

    const job = this.jobRepository.create({
      workRequirementId,
      status: "PENDING",
      attempts: 0,
    });
    const savedJob = await this.jobRepository.save(job);
    await this.queueService.enqueue(savedJob.id, workRequirementId, requirement.priority);
    return savedJob;
  }
}
