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
  // Clear the vendor and vendor document tables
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

describe("Vendor Documents CRUD API", () => {
  let vendor: Vendor;

  const testVendor = {
    name: "Beta Logistics",
    vendorType: "Agency",
    category: "Logistics",
    contactName: "Bob Smith",
    contactEmail: "beta.logistics@example.com",
    contactPhone: "+1234567890",
    operatingLocation: "Chicago, USA",
  };

  const testDoc = {
    documentType: "Tax Registration",
    documentNumber: "TAX-12345",
    status: "PENDING",
    expiryDate: "2027-12-31T00:00:00.000Z",
    fileName: "tax_reg.pdf",
    fileUrl: "http://storage.example.com/docs/tax_reg.pdf",
  };

  beforeEach(async () => {
    // Create a base vendor for nested routing tests
    const vendorRepository = AppDataSource.getRepository(Vendor);
    vendor = await vendorRepository.save(vendorRepository.create(testVendor));
  });

  describe("POST /vendors/:vendorId/documents", () => {
    it("should successfully create a new vendor document", async () => {
      const response = await request(app)
        .post(`/vendors/${vendor.id}/documents`)
        .send(testDoc);

      expect(response.status).toBe(201);
      expect(response.body).toHaveProperty("id");
      expect(response.body.documentType).toBe(testDoc.documentType);
      expect(response.body.documentNumber).toBe(testDoc.documentNumber);
      expect(response.body.vendorId).toBe(vendor.id);
    });

    it("should return 400 if required fields are missing", async () => {
      const response = await request(app)
        .post(`/vendors/${vendor.id}/documents`)
        .send({ documentNumber: "123" }); // missing documentType

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("Validation failed");
    });

    it("should return 400 if status is invalid", async () => {
      const response = await request(app)
        .post(`/vendors/${vendor.id}/documents`)
        .send({
          ...testDoc,
          status: "INVALID_STATUS",
        });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("Validation failed");
    });

    it("should return 404 if the vendor does not exist", async () => {
      const response = await request(app)
        .post("/vendors/9999/documents")
        .send(testDoc);

      expect(response.status).toBe(404);
      expect(response.body.message).toBe("Vendor not found");
    });
  });

  describe("GET /vendors/:vendorId/documents", () => {
    it("should retrieve all documents for the vendor", async () => {
      const docRepository = AppDataSource.getRepository(VendorDocument);
      await docRepository.save([
        { ...testDoc, expiryDate: new Date(testDoc.expiryDate), vendorId: vendor.id },
        { ...testDoc, expiryDate: new Date(testDoc.expiryDate), documentType: "Insurance", vendorId: vendor.id },
      ]);

      const response = await request(app).get(`/vendors/${vendor.id}/documents`);

      expect(response.status).toBe(200);
      expect(response.body.length).toBe(2);
    });

    it("should return 404 if the vendor does not exist", async () => {
      const response = await request(app).get("/vendors/9999/documents");
      expect(response.status).toBe(404);
    });
  });

  describe("GET /vendors/:vendorId/documents/:id", () => {
    it("should retrieve a specific document by ID", async () => {
      const docRepository = AppDataSource.getRepository(VendorDocument);
      const doc = await docRepository.save(docRepository.create({ ...testDoc, vendorId: vendor.id }));

      const response = await request(app).get(`/vendors/${vendor.id}/documents/${doc.id}`);

      expect(response.status).toBe(200);
      expect(response.body.documentType).toBe(testDoc.documentType);
    });

    it("should return 404 if the vendor does not exist or does not own the document", async () => {
      const docRepository = AppDataSource.getRepository(VendorDocument);
      const doc = await docRepository.save(docRepository.create({ ...testDoc, vendorId: vendor.id }));

      const response = await request(app).get(`/vendors/9999/documents/${doc.id}`);
      expect(response.status).toBe(404);
    });

    it("should return 404 if the document does not exist", async () => {
      const response = await request(app).get(`/vendors/${vendor.id}/documents/9999`);
      expect(response.status).toBe(404);
    });
  });

  describe("PATCH /vendors/:vendorId/documents/:id", () => {
    it("should successfully update document metadata", async () => {
      const docRepository = AppDataSource.getRepository(VendorDocument);
      const doc = await docRepository.save(docRepository.create({ ...testDoc, vendorId: vendor.id }));

      const response = await request(app)
        .patch(`/vendors/${vendor.id}/documents/${doc.id}`)
        .send({
          status: "VERIFIED",
          documentNumber: "NEW-TAX-777",
        });

      expect(response.status).toBe(200);
      expect(response.body.status).toBe("VERIFIED");
      expect(response.body.documentNumber).toBe("NEW-TAX-777");

      const updated = await docRepository.findOneBy({ id: doc.id });
      expect(updated?.status).toBe("VERIFIED");
      expect(updated?.documentNumber).toBe("NEW-TAX-777");
    });

    it("should return 400 on invalid status update", async () => {
      const docRepository = AppDataSource.getRepository(VendorDocument);
      const doc = await docRepository.save(docRepository.create({ ...testDoc, vendorId: vendor.id }));

      const response = await request(app)
        .patch(`/vendors/${vendor.id}/documents/${doc.id}`)
        .send({
          status: "EXPIRED_BAD_VALUE",
        });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("Validation failed");
    });

    it("should return 404 if incorrect vendor ownership during update", async () => {
      const docRepository = AppDataSource.getRepository(VendorDocument);
      const doc = await docRepository.save(docRepository.create({ ...testDoc, vendorId: vendor.id }));

      const response = await request(app)
        .patch(`/vendors/9999/documents/${doc.id}`)
        .send({
          status: "VERIFIED",
        });

      expect(response.status).toBe(404);
    });
  });

  describe("DELETE /vendors/:vendorId/documents/:id", () => {
    it("should successfully delete a vendor document", async () => {
      const docRepository = AppDataSource.getRepository(VendorDocument);
      const doc = await docRepository.save(docRepository.create({ ...testDoc, vendorId: vendor.id }));

      const response = await request(app).delete(`/vendors/${vendor.id}/documents/${doc.id}`);

      expect(response.status).toBe(200);
      expect(response.body.message).toBe("Document deleted successfully");

      const deleted = await docRepository.findOneBy({ id: doc.id });
      expect(deleted).toBeNull();
    });

    it("should return 404 if incorrect vendor ownership during deletion", async () => {
      const docRepository = AppDataSource.getRepository(VendorDocument);
      const doc = await docRepository.save(docRepository.create({ ...testDoc, vendorId: vendor.id }));

      const response = await request(app).delete(`/vendors/9999/documents/${doc.id}`);
      expect(response.status).toBe(404);

      const stillExists = await docRepository.findOneBy({ id: doc.id });
      expect(stillExists).not.toBeNull();
    });
  });
});
