import request from "supertest";
import app from "../../../app";
import { AppDataSource } from "../../../config/db";
import { WorkRequirement } from "../work-requirement.entity";
import { Vendor } from "../../vendors/vendor.entity";
import { VendorDocument } from "../../vendors/vendor-document.entity";
import { Client } from "pg";

beforeAll(async () => {
  // Check and create test database automatically if not present
  const pgClient = new Client({
    host: process.env.DB_HOST || "localhost",
    port: parseInt(process.env.DB_PORT || "5432", 10),
    user: process.env.DB_USER || "nerveuser",
    password: process.env.DB_PASSWORD || "nervepassword",
    database: "postgres",
  });

  await pgClient.connect();
  try {
    const res = await pgClient.query("SELECT 1 FROM pg_database WHERE datname = 'nervedb_test'");
    if (res.rowCount === 0) {
      await pgClient.query("CREATE DATABASE nervedb_test");
    }
  } catch (err) {
    console.error("Failed to ensure test database exists:", err);
  } finally {
    await pgClient.end();
  }

  // Initialize the database connection before running tests
  if (!AppDataSource.isInitialized) {
    await AppDataSource.initialize();
  }
});

beforeEach(async () => {
  // Clear tables in reverse dependency order
  const reqRepository = AppDataSource.getRepository(WorkRequirement);
  const docRepository = AppDataSource.getRepository(VendorDocument);
  const vendorRepository = AppDataSource.getRepository(Vendor);

  await reqRepository.createQueryBuilder().delete().execute();
  await docRepository.createQueryBuilder().delete().execute();
  await vendorRepository.createQueryBuilder().delete().execute();
});

afterAll(async () => {
  if (AppDataSource.isInitialized) {
    await AppDataSource.destroy();
  }
});

describe("Work Requirement CRUD & Recommendation API", () => {
  const testRequirement = {
    title: "Software Engineering Project",
    category: "IT",
    location: "New York, USA",
    estimatedValue: 150000.0,
    priority: "HIGH",
    expectedStartDate: new Date("2028-10-15T00:00:00.000Z").toISOString(),
  };

  describe("POST /work-requirements", () => {
    it("should successfully create a new work requirement", async () => {
      const response = await request(app)
        .post("/work-requirements")
        .send(testRequirement);

      expect(response.status).toBe(201);
      expect(response.body).toHaveProperty("id");
      expect(response.body.title).toBe(testRequirement.title);
      expect(response.body.priority).toBe("HIGH");
      expect(response.body.estimatedValue).toBe(150000.0);
    });

    it("should return 400 validation error if required fields are missing", async () => {
      const response = await request(app)
        .post("/work-requirements")
        .send({ title: "Short" });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("Validation failed");
    });

    it("should return 400 validation error if priority is invalid", async () => {
      const response = await request(app)
        .post("/work-requirements")
        .send({ ...testRequirement, priority: "URGENT" });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("Validation failed");
    });
  });

  describe("GET /work-requirements", () => {
    it("should retrieve all work requirements", async () => {
      const repository = AppDataSource.getRepository(WorkRequirement);
      await repository.save([
        repository.create(testRequirement),
        repository.create({
          ...testRequirement,
          title: "Logistics Project",
          category: "Logistics",
        }),
      ]);

      const response = await request(app).get("/work-requirements");
      expect(response.status).toBe(200);
      expect(response.body.length).toBe(2);
    });
  });

  describe("GET /work-requirements/:id", () => {
    it("should retrieve a single work requirement by ID", async () => {
      const repository = AppDataSource.getRepository(WorkRequirement);
      const saved = await repository.save(repository.create(testRequirement));

      const response = await request(app).get(`/work-requirements/${saved.id}`);
      expect(response.status).toBe(200);
      expect(response.body.title).toBe(testRequirement.title);
    });

    it("should return 404 if not found", async () => {
      const response = await request(app).get("/work-requirements/9999");
      expect(response.status).toBe(404);
    });
  });

  describe("PATCH /work-requirements/:id", () => {
    it("should update an existing work requirement", async () => {
      const repository = AppDataSource.getRepository(WorkRequirement);
      const saved = await repository.save(repository.create(testRequirement));

      const response = await request(app)
        .patch(`/work-requirements/${saved.id}`)
        .send({
          title: "Updated Title",
          priority: "CRITICAL",
        });

      expect(response.status).toBe(200);
      expect(response.body.title).toBe("Updated Title");
      expect(response.body.priority).toBe("CRITICAL");

      const inDb = await repository.findOneBy({ id: saved.id });
      expect(inDb?.title).toBe("Updated Title");
      expect(inDb?.priority).toBe("CRITICAL");
    });

    it("should return 404 when updating non-existent requirement", async () => {
      const response = await request(app)
        .patch("/work-requirements/9999")
        .send({ title: "Does Not Matter" });

      expect(response.status).toBe(404);
    });
  });

  describe("DELETE /work-requirements/:id", () => {
    it("should successfully delete a work requirement", async () => {
      const repository = AppDataSource.getRepository(WorkRequirement);
      const saved = await repository.save(repository.create(testRequirement));

      const response = await request(app).delete(`/work-requirements/${saved.id}`);
      expect(response.status).toBe(200);
      expect(response.body.message).toContain("deleted successfully");

      const deleted = await repository.findOneBy({ id: saved.id });
      expect(deleted).toBeNull();
    });
  });

  describe("GET /work-requirements/:id/recommendations", () => {
    it("should recommend suitable vendors based on matching category and active status", async () => {
      const vendorRepository = AppDataSource.getRepository(Vendor);
      const docRepository = AppDataSource.getRepository(VendorDocument);
      const reqRepository = AppDataSource.getRepository(WorkRequirement);

      // Create a requirement for "IT" in New York, USA
      const req = await reqRepository.save(reqRepository.create(testRequirement));

      // Vendor A: Active, IT category, 4.0 rating, location exact match, no documents, rate 120000.0 (<= 150000.0)
      await vendorRepository.save(
        vendorRepository.create({
          name: "Vendor A",
          vendorType: "Contractor",
          category: "IT",
          contactName: "Contact A",
          contactEmail: "a@example.com",
          contactPhone: "123",
          operatingLocation: "New York, USA",
          rating: 4.0,
          rate: 120000.0,
          currentStatus: "ACTIVE",
        })
      );

      // Vendor B: Active, IT category, 5.0 rating, location same country, 1 verified doc, 1 expired doc, rate 180000.0 (exceeds by 20%)
      const vendorB = await vendorRepository.save(
        vendorRepository.create({
          name: "Vendor B",
          vendorType: "Agency",
          category: "IT",
          contactName: "Contact B",
          contactEmail: "b@example.com",
          contactPhone: "456",
          operatingLocation: "San Francisco, USA",
          rating: 5.0,
          rate: 180000.0,
          currentStatus: "ACTIVE",
        })
      );

      // Add documents for Vendor B
      await docRepository.save([
        docRepository.create({
          vendorId: vendorB.id,
          documentType: "Tax ID",
          status: "VERIFIED",
          expiryDate: new Date("2030-01-01"), // future
        }),
        docRepository.create({
          vendorId: vendorB.id,
          documentType: "Insurance",
          status: "VERIFIED",
          expiryDate: new Date("2020-01-01"), // past / expired
        }),
      ]);

      // Vendor C: Inactive, IT category
      await vendorRepository.save(
        vendorRepository.create({
          name: "Vendor C",
          vendorType: "Agency",
          category: "IT",
          contactName: "Contact C",
          contactEmail: "c@example.com",
          contactPhone: "789",
          operatingLocation: "New York, USA",
          rating: 4.5,
          rate: 100000.0,
          currentStatus: "INACTIVE",
        })
      );

      // Vendor D: Active, Logistics category (mismatch)
      await vendorRepository.save(
        vendorRepository.create({
          name: "Vendor D",
          vendorType: "Contractor",
          category: "Logistics",
          contactName: "Contact D",
          contactEmail: "d@example.com",
          contactPhone: "000",
          operatingLocation: "New York, USA",
          rating: 4.8,
          rate: 100000.0,
          currentStatus: "ACTIVE",
        })
      );

      // Perform request
      const response = await request(app).get(`/work-requirements/${req.id}/recommendations`);

      expect(response.status).toBe(200);
      // Vendor C (Inactive) and Vendor D (Logistics Category mismatch) must be excluded.
      // So only Vendor A and Vendor B should be in recommendations.
      expect(response.body.length).toBe(2);

      const recs = response.body;

      // Let's verify the scores math:
      // Req is HIGH priority. Weights: Rating = 0.30, Location = 0.25, Documents = 0.30, Budget = 0.15

      // Vendor A:
      // Rating score: (4.0 / 5.0) * 100 = 80.0
      // Location score: exact match ("New York, USA") = 100.0
      // Document score: no docs = 50.0
      // Budget score: 120000 <= 150000 = 100.0
      // Final A = 80.0 * 0.30 + 100.0 * 0.25 + 50.0 * 0.30 + 100.0 * 0.15 = 24.0 + 25.0 + 15.0 + 15.0 = 79.0

      // Vendor B:
      // Rating score: (5.0 / 5.0) * 100 = 100.0
      // Location score: same country ("San Francisco, USA") = 50.0
      // Document score: 1 of 2 compliant = 50.0
      // Budget score: exceeds by 20% = 70.0
      // Final B = 100.0 * 0.30 + 50.0 * 0.25 + 50.0 * 0.30 + 70.0 * 0.15 = 30.0 + 12.5 + 15.0 + 10.5 = 68.0

      // Check sorting order (Vendor A has 79.00, Vendor B has 68.00, so A should be first)
      expect(recs[0].vendor.name).toBe("Vendor A");
      expect(recs[0].score).toBe(79.0);
      expect(recs[0].breakdown.ratingScore).toBe(80.0);
      expect(recs[0].breakdown.locationScore).toBe(100.0);
      expect(recs[0].breakdown.documentScore).toBe(50.0);
      expect(recs[0].breakdown.budgetScore).toBe(100.0);

      expect(recs[1].vendor.name).toBe("Vendor B");
      expect(recs[1].score).toBe(68.0);
      expect(recs[1].breakdown.ratingScore).toBe(100.0);
      expect(recs[1].breakdown.locationScore).toBe(50.0);
      expect(recs[1].breakdown.documentScore).toBe(50.0);
      expect(recs[1].breakdown.budgetScore).toBe(70.0);

      // Verify explanation details
      expect(recs[0].breakdown.explanation).toContain("Vendor 'Vendor A' matches category 'IT' and is ACTIVE.");
      expect(recs[0].breakdown.explanation).toContain("Rating Score: 80.0/100");
      expect(recs[0].breakdown.explanation).toContain("Location Score: 100.0/100");
      expect(recs[0].breakdown.explanation).toContain("Document Score: 50.0/100");
      expect(recs[0].breakdown.explanation).toContain("Budget Compatibility Score: 100.0/100");
      expect(recs[0].breakdown.explanation).toContain("final recommendation score is 79.00/100");
    });
  });
});
