import { AppDataSource } from "../../config/db";
import { WorkRequirement } from "./work-requirement.entity";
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
  private vendorRepository = AppDataSource.getRepository(Vendor);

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

  async getRecommendations(requirement: WorkRequirement): Promise<VendorRecommendation[]> {
    // Fetch all active vendors with their documents
    const vendors = await this.vendorRepository.find({
      where: { currentStatus: "ACTIVE" },
      relations: ["documents"],
    });

    // 1. Shortlist by category (case-insensitive match)
    const shortlistedVendors = vendors.filter(
      (vendor) => vendor.category.toLowerCase() === requirement.category.toLowerCase()
    );

    // 2. Define weights based on priority (rating, location, documents, budget)
    let ratingWeight = 0.20;
    let locationWeight = 0.30;
    let documentWeight = 0.20;
    let budgetWeight = 0.30;

    switch (requirement.priority.toUpperCase()) {
      case "LOW":
        ratingWeight = 0.15;
        locationWeight = 0.40;
        documentWeight = 0.15;
        budgetWeight = 0.30;
        break;
      case "MEDIUM":
        ratingWeight = 0.20;
        locationWeight = 0.30;
        documentWeight = 0.20;
        budgetWeight = 0.30;
        break;
      case "HIGH":
        ratingWeight = 0.30;
        locationWeight = 0.25;
        documentWeight = 0.30;
        budgetWeight = 0.15;
        break;
      case "CRITICAL":
        ratingWeight = 0.40;
        locationWeight = 0.20;
        documentWeight = 0.30;
        budgetWeight = 0.10;
        break;
    }

    const currentTime = new Date();
    const recommendations: VendorRecommendation[] = [];

    for (const vendor of shortlistedVendors) {
      // 3. Component Scores (0 to 100)

      // A. Rating Score
      const ratingScore = Math.min(100, Math.max(0, (vendor.rating / 5.0) * 100));

      // B. Location Score
      let locationScore = 10.0;
      let locationMatchDetail = "default (planetary distance)";
      const vendorLoc = vendor.operatingLocation.trim().toLowerCase();
      const reqLoc = requirement.location.trim().toLowerCase();

      if (vendorLoc === reqLoc) {
        locationScore = 100.0;
        locationMatchDetail = "exact match";
      } else {
        const vendorCountry = this.extractCountry(vendor.operatingLocation);
        const reqCountry = this.extractCountry(requirement.location);
        if (vendorCountry && reqCountry && vendorCountry === reqCountry) {
          locationScore = 50.0;
          locationMatchDetail = "same country";
        }
      }

      // C. Document Score
      let documentScore = 50.0;
      let compliantCount = 0;
      const totalDocs = vendor.documents ? vendor.documents.length : 0;
      let docDetail = "no documents registered (neutral)";

      if (totalDocs > 0) {
        for (const doc of vendor.documents) {
          const isVerified = doc.status === "VERIFIED";
          const isExpired = doc.expiryDate ? new Date(doc.expiryDate) <= currentTime : false;
          if (isVerified && !isExpired) {
            compliantCount++;
          }
        }
        documentScore = (compliantCount / totalDocs) * 100;
        docDetail = `${compliantCount}/${totalDocs} compliant (verified & unexpired)`;
      }

      // D. Budget Compatibility Score
      let budgetScore = 10.0;
      let budgetDetail = "exceeds estimated value significantly";

      if (vendor.rate <= requirement.estimatedValue) {
        budgetScore = 100.0;
        budgetDetail = "within estimated value";
      } else {
        const exceedRatio = (vendor.rate - requirement.estimatedValue) / requirement.estimatedValue;
        if (exceedRatio <= 0.20) {
          budgetScore = 70.0;
          budgetDetail = `exceeds estimated value by ${(exceedRatio * 100).toFixed(1)}% (<= 20%)`;
        } else if (exceedRatio <= 0.50) {
          budgetScore = 40.0;
          budgetDetail = `exceeds estimated value by ${(exceedRatio * 100).toFixed(1)}% (<= 50%)`;
        } else {
          budgetDetail = `exceeds estimated value by ${(exceedRatio * 100).toFixed(1)}% (> 50%)`;
        }
      }

      // 4. Final Weighted Score calculation
      const finalScore =
        ratingScore * ratingWeight +
        locationScore * locationWeight +
        documentScore * documentWeight +
        budgetScore * budgetWeight;

      const explanation = `Vendor '${vendor.name}' matches category '${requirement.category}' and is ACTIVE. ` +
        `Rating Score: ${ratingScore.toFixed(1)}/100 (based on rating ${vendor.rating}/5). ` +
        `Location Score: ${locationScore.toFixed(1)}/100 (relation: ${locationMatchDetail}). ` +
        `Document Score: ${documentScore.toFixed(1)}/100 (status: ${docDetail}). ` +
        `Budget Compatibility Score: ${budgetScore.toFixed(1)}/100 (vendor rate: ${vendor.rate}, requirement estimated value: ${requirement.estimatedValue} - ${budgetDetail}). ` +
        `Applying priority ${requirement.priority} weights (Rating: ${(ratingWeight * 100).toFixed(0)}%, ` +
        `Location: ${(locationWeight * 100).toFixed(0)}%, Documents: ${(documentWeight * 100).toFixed(0)}%, ` +
        `Budget: ${(budgetWeight * 100).toFixed(0)}%), ` +
        `the final recommendation score is ${finalScore.toFixed(2)}/100.`;

      // Remove the documents relation from returned vendor object to keep response payload clean
      const { documents, ...vendorDetails } = vendor;

      recommendations.push({
        vendor: vendorDetails,
        score: parseFloat(finalScore.toFixed(2)),
        breakdown: {
          ratingScore: parseFloat(ratingScore.toFixed(2)),
          locationScore: parseFloat(locationScore.toFixed(2)),
          documentScore: parseFloat(documentScore.toFixed(2)),
          budgetScore: parseFloat(budgetScore.toFixed(2)),
          weightsApplied: {
            rating: ratingWeight,
            location: locationWeight,
            documents: documentWeight,
            budget: budgetWeight,
          },
          explanation,
        },
      });
    }

    // Sort by score descending
    return recommendations.sort((a, b) => b.score - a.score);
  }

  private extractCountry(location: string): string {
    const parts = location.split(",");
    if (parts.length === 0) return "";
    return parts[parts.length - 1].trim().toLowerCase();
  }
}
