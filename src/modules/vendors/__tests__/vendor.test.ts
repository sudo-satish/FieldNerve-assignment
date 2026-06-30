import request from "supertest";
import app from "../../../app";
import { AppDataSource } from "../../../config/db";
import { Vendor } from "../vendor.entity";
import { VendorDocument } from "../vendor-document.entity";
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
  // Clear the vendor and vendor document tables between tests
  const docRepository = AppDataSource.getRepository(VendorDocument);
  const vendorRepository = AppDataSource.getRepository(Vendor);
  await docRepository.createQueryBuilder().delete().execute();
  await vendorRepository.createQueryBuilder().delete().execute();
});

afterAll(async () => {
  if (AppDataSource.isInitialized) {
    await AppDataSource.destroy();
  }
});

describe("Vendor CRUD API", () => {
  const testVendor = {
    name: "Acme Logistics",
    vendorType: "Agency",
    category: "Logistics",
    contactName: "John Doe",
    contactEmail: "acme.logistics@example.com",
    contactPhone: "+1234567890",
    operatingLocation: "New York, USA",
    rating: 4.5,
    currentStatus: "ACTIVE",
    description: "Provide general delivery services",
    website: "https://acmelogistics.example.com",
  };

  describe("POST /vendors", () => {
    it("should successfully create a new vendor", async () => {
      const response = await request(app)
        .post("/vendors")
        .send(testVendor);

      expect(response.status).toBe(201);
      expect(response.body).toHaveProperty("id");
      expect(response.body.name).toBe(testVendor.name);
      expect(response.body.contactEmail).toBe(testVendor.contactEmail);
      expect(response.body.rating).toBe(4.5);
    });

    it("should return 400 if required fields are missing", async () => {
      const response = await request(app)
        .post("/vendors")
        .send({ name: "Acme Logistics" }); // missing email, phone, etc.

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("Validation failed");
      expect(response.body.errors).toContainEqual(
        expect.objectContaining({
          field: "contactEmail",
        })
      );
    });

    it("should return 400 if contactEmail already exists", async () => {
      // Register once
      await request(app).post("/vendors").send(testVendor);

      // Register second time
      const response = await request(app)
        .post("/vendors")
        .send({
          ...testVendor,
          name: "Acme Logistics Copy",
        });

      expect(response.status).toBe(400);
      expect(response.body.message).toContain("already exists");
    });
  });

  describe("GET /vendors", () => {
    it("should retrieve all vendors", async () => {
      const vendorRepository = AppDataSource.getRepository(Vendor);
      const vendor1 = vendorRepository.create({
        ...testVendor,
        contactEmail: "vendor1@example.com",
      });
      const vendor2 = vendorRepository.create({
        ...testVendor,
        name: "Second Vendor",
        contactEmail: "vendor2@example.com",
      });
      await vendorRepository.save([vendor1, vendor2]);

      const response = await request(app).get("/vendors");

      expect(response.status).toBe(200);
      expect(response.body.length).toBe(2);
    });
  });

  describe("GET /vendors/:id", () => {
    it("should retrieve a vendor by ID", async () => {
      const vendorRepository = AppDataSource.getRepository(Vendor);
      const vendor = await vendorRepository.save(vendorRepository.create(testVendor));

      const response = await request(app).get(`/vendors/${vendor.id}`);

      expect(response.status).toBe(200);
      expect(response.body.name).toBe(testVendor.name);
    });

    it("should return 404 if vendor does not exist", async () => {
      const response = await request(app).get("/vendors/9999");
      expect(response.status).toBe(404);
      expect(response.body.message).toBe("Vendor not found");
    });

    it("should return 400 if ID is not numeric", async () => {
      const response = await request(app).get("/vendors/abc");
      expect(response.status).toBe(400);
      expect(response.body.message).toBe("Validation failed");
    });
  });

  describe("PATCH /vendors/:id", () => {
    it("should successfully update an existing vendor", async () => {
      const vendorRepository = AppDataSource.getRepository(Vendor);
      const vendor = await vendorRepository.save(vendorRepository.create(testVendor));

      const response = await request(app)
        .patch(`/vendors/${vendor.id}`)
        .send({
          name: "Acme Logistics Updated",
          rating: 4.8,
        });

      expect(response.status).toBe(200);
      expect(response.body.name).toBe("Acme Logistics Updated");
      expect(response.body.rating).toBe(4.8);

      const updatedInDb = await vendorRepository.findOneBy({ id: vendor.id });
      expect(updatedInDb?.name).toBe("Acme Logistics Updated");
      expect(updatedInDb?.rating).toBe(4.8);
    });

    it("should return 400 if updating with invalid data", async () => {
      const vendorRepository = AppDataSource.getRepository(Vendor);
      const vendor = await vendorRepository.save(vendorRepository.create(testVendor));

      const response = await request(app)
        .patch(`/vendors/${vendor.id}`)
        .send({
          rating: 10, // out of range (0-5)
          contactEmail: "invalid-email",
        });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("Validation failed");
    });

    it("should return 404 if vendor to update does not exist", async () => {
      const response = await request(app)
        .patch("/vendors/9999")
        .send({ name: "Does Not Exist" });

      expect(response.status).toBe(404);
    });
  });

  describe("DELETE /vendors/:id", () => {
    it("should delete an existing vendor", async () => {
      const vendorRepository = AppDataSource.getRepository(Vendor);
      const vendor = await vendorRepository.save(vendorRepository.create(testVendor));

      const response = await request(app).delete(`/vendors/${vendor.id}`);

      expect(response.status).toBe(200);
      expect(response.body.message).toBe("Vendor deleted successfully");

      const deleted = await vendorRepository.findOneBy({ id: vendor.id });
      expect(deleted).toBeNull();
    });

    it("should return 404 if vendor to delete does not exist", async () => {
      const response = await request(app).delete("/vendors/9999");
      expect(response.status).toBe(404);
    });
  });
});
