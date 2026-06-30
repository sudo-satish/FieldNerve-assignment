import { AppDataSource } from "./db";
import { Vendor } from "../modules/vendors/vendor.entity";
import { VendorDocument } from "../modules/vendors/vendor-document.entity";
import { WorkRequirement } from "../modules/work-requirements/work-requirement.entity";
import { logger } from "./logger";

const dummyVendors = [
  {
    name: "Alpha Logistics",
    vendorType: "Agency",
    category: "Logistics",
    contactName: "John Doe",
    contactEmail: "alpha.logistics@example.com",
    contactPhone: "+1234567890",
    operatingLocation: "New York, USA",
    rating: 4.8,
    rate: 12000.0,
    currentStatus: "ACTIVE",
    description: "Express shipping and courier service",
    website: "https://alphalogistics.example.com",
  },
  {
    name: "Byte Builders",
    vendorType: "Contractor",
    category: "IT",
    contactName: "Jane Smith",
    contactEmail: "byte.builders@example.com",
    contactPhone: "+1987654321",
    operatingLocation: "San Francisco, USA",
    rating: 4.2,
    rate: 50000.0,
    currentStatus: "ACTIVE",
    description: "Custom software development agency",
    website: "https://bytebuilders.example.com",
  },
  {
    name: "Cater Choice",
    vendorType: "Agency",
    category: "Catering",
    contactName: "David Lee",
    contactEmail: "cater.choice@example.com",
    contactPhone: "+1122334455",
    operatingLocation: "Los Angeles, USA",
    rating: 4.5,
    rate: 20000.0,
    currentStatus: "ACTIVE",
    description: "Full service corporate catering",
    website: "https://caterchoice.example.com",
  },
  {
    name: "Delta Maintenance",
    vendorType: "Independent",
    category: "Maintenance",
    contactName: "Robert Miller",
    contactEmail: "delta.maint@example.com",
    contactPhone: "+1555666777",
    operatingLocation: "Chicago, USA",
    rating: 3.9,
    rate: 9000.0,
    currentStatus: "PENDING",
    description: "HVAC and general facility repair services",
    website: "",
  },
  {
    name: "Echo Marketing",
    vendorType: "Agency",
    category: "Marketing",
    contactName: "Sarah Connor",
    contactEmail: "echo.marketing@example.com",
    contactPhone: "+1888999000",
    operatingLocation: "Miami, USA",
    rating: 4.7,
    rate: 15000.0,
    currentStatus: "ACTIVE",
    description: "Digital branding and SEO advertising campaigns",
    website: "https://echomarketing.example.com",
  },
  {
    name: "Falcon Security",
    vendorType: "Contractor",
    category: "Security",
    contactName: "James Bond",
    contactEmail: "falcon.security@example.com",
    contactPhone: "+1777888999",
    operatingLocation: "Washington D.C., USA",
    rating: 4.6,
    rate: 30000.0,
    currentStatus: "ACTIVE",
    description: "Commercial and residential protection systems",
    website: "https://falconsecurity.example.com",
  },
  {
    name: "Green Grocers Ltd",
    vendorType: "Agency",
    category: "Catering",
    contactName: "Emma Watson",
    contactEmail: "green.grocers@example.com",
    contactPhone: "+1222333444",
    operatingLocation: "Boston, USA",
    rating: 4.1,
    rate: 18000.0,
    currentStatus: "INACTIVE",
    description: "Organic food suppliers and caterers",
    website: "https://greengrocers.example.com",
  },
  {
    name: "Horizon Consulting",
    vendorType: "Independent",
    category: "Consulting",
    contactName: "Steve Rogers",
    contactEmail: "horizon.consult@example.com",
    contactPhone: "+1333444555",
    operatingLocation: "Seattle, USA",
    rating: 4.9,
    rate: 40000.0,
    currentStatus: "ACTIVE",
    description: "Corporate strategy and cloud architectural advisory",
    website: "https://horizonconsulting.example.com",
  },
  {
    name: "Infinity Printing",
    vendorType: "Agency",
    category: "Marketing",
    contactName: "Bruce Banner",
    contactEmail: "infinity.printing@example.com",
    contactPhone: "+1444555666",
    operatingLocation: "Austin, USA",
    rating: 4.3,
    rate: 10000.0,
    currentStatus: "SUSPENDED",
    description: "Bulk document printing and promotional materials",
    website: "https://infinityprinting.example.com",
  },
  {
    name: "Jupiter Transit",
    vendorType: "Contractor",
    category: "Logistics",
    contactName: "Peter Parker",
    contactEmail: "jupiter.transit@example.com",
    contactPhone: "+1666777888",
    operatingLocation: "Houston, USA",
    rating: 4.4,
    rate: 14000.0,
    currentStatus: "ACTIVE",
    description: "Freight transport and delivery",
    website: "",
  },
];

const dummyWorkRequirements = [
  {
    title: "Server Room Infrastructure Maintenance",
    category: "IT",
    location: "San Francisco, USA",
    estimatedValue: 45000.0,
    priority: "HIGH",
    expectedStartDate: new Date("2027-08-15T00:00:00.000Z"),
  },
  {
    title: "Quarterly Office Relocation Services",
    category: "Logistics",
    location: "Houston, USA",
    estimatedValue: 15000.0,
    priority: "LOW",
    expectedStartDate: new Date("2027-09-01T00:00:00.000Z"),
  },
  {
    title: "Annual Executive Conference Catering",
    category: "Catering",
    location: "Los Angeles, USA",
    estimatedValue: 28000.0,
    priority: "MEDIUM",
    expectedStartDate: new Date("2027-07-20T00:00:00.000Z"),
  },
  {
    title: "Facility Emergency Repair & HVAC Service",
    category: "Maintenance",
    location: "Chicago, USA",
    estimatedValue: 12000.0,
    priority: "CRITICAL",
    expectedStartDate: new Date("2027-07-05T00:00:00.000Z"),
  },
];

async function seed() {
  logger.info("Starting database seeding...");
  
  if (!AppDataSource.isInitialized) {
    await AppDataSource.initialize();
  }

  const vendorRepository = AppDataSource.getRepository(Vendor);
  const docRepository = AppDataSource.getRepository(VendorDocument);
  const reqRepository = AppDataSource.getRepository(WorkRequirement);
  
  // Clean existing tables using QueryBuilder to avoid foreign key conflicts
  logger.info("Clearing existing documents, vendors, and work requirements...");
  await reqRepository.createQueryBuilder().delete().execute();
  await docRepository.createQueryBuilder().delete().execute();
  await vendorRepository.createQueryBuilder().delete().execute();

  logger.info(`Inserting ${dummyVendors.length} vendors and their documents...`);
  for (const vData of dummyVendors) {
    const vendor = vendorRepository.create(vData);
    const savedVendor = await vendorRepository.save(vendor);

    // Create 2 dummy documents for this vendor
    const docs = [
      {
        documentType: "Tax Registration",
        documentNumber: `TAX-${savedVendor.id}992`,
        status: "VERIFIED",
        expiryDate: new Date("2028-12-31T00:00:00.000Z"),
        fileName: "tax_registration_doc.pdf",
        fileUrl: `https://storage.example.com/nervefield/vendors/${savedVendor.id}/tax.pdf`,
      },
      {
        documentType: "Insurance",
        documentNumber: `INS-${savedVendor.id}881`,
        status: "PENDING",
        expiryDate: new Date("2027-06-30T00:00:00.000Z"),
        fileName: "liability_insurance.pdf",
        fileUrl: `https://storage.example.com/nervefield/vendors/${savedVendor.id}/insurance.pdf`,
      }
    ];

    for (const docData of docs) {
      const doc = docRepository.create({ ...docData, vendorId: savedVendor.id });
      await docRepository.save(doc);
    }
  }

  logger.info(`Inserting ${dummyWorkRequirements.length} work requirements...`);
  for (const reqData of dummyWorkRequirements) {
    const requirement = reqRepository.create(reqData);
    await reqRepository.save(requirement);
  }

  logger.info("Database seeded successfully!");
}

seed()
  .then(async () => {
    await AppDataSource.destroy();
    process.exit(0);
  })
  .catch(async (error) => {
    logger.error("Error seeding database: " + error);
    if (AppDataSource.isInitialized) {
      await AppDataSource.destroy();
    }
    process.exit(1);
  });
