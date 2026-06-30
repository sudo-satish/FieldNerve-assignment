import { z } from "zod";

export const createVendorSchema = z.object({
  body: z.object({
    name: z.string({ message: "Name is required" }).min(1, "Name is required"),
    vendorType: z.enum(["Agency", "Independent", "Contractor"], {
      message: "Invalid vendor type. Allowed: Agency, Independent, Contractor",
    }),
    category: z.string({ message: "Category is required" }).min(1, "Category is required"),
    contactName: z.string({ message: "Contact name is required" }).min(1, "Contact name is required"),
    contactEmail: z.string({ message: "Contact email is required" }).email("Invalid email format"),
    contactPhone: z.string({ message: "Contact phone is required" }).min(1, "Contact phone is required"),
    operatingLocation: z.string({ message: "Operating location is required" }).min(1, "Operating location is required"),
    rating: z.number().min(0).max(5).default(0.0).optional(),
    rate: z.number().min(0, "Rate must be positive").default(0.0).optional(),
    currentStatus: z.enum(["ACTIVE", "INACTIVE", "PENDING", "SUSPENDED"]).default("ACTIVE").optional(),
    description: z.string().optional(),
    website: z.string().url("Invalid website URL").optional().or(z.literal("")).or(z.null()),
  }),
});

export const updateVendorSchema = z.object({
  body: z.object({
    name: z.string().min(1).optional(),
    vendorType: z.enum(["Agency", "Independent", "Contractor"]).optional(),
    category: z.string().min(1).optional(),
    contactName: z.string().min(1).optional(),
    contactEmail: z.string().email("Invalid email format").optional(),
    contactPhone: z.string().min(1).optional(),
    operatingLocation: z.string().min(1).optional(),
    rating: z.number().min(0, "Rating must be between 0 and 5").max(5, "Rating must be between 0 and 5").optional(),
    rate: z.number().min(0, "Rate must be positive").optional(),
    currentStatus: z.enum(["ACTIVE", "INACTIVE", "PENDING", "SUSPENDED"]).optional(),
    description: z.string().optional(),
    website: z.string().url("Invalid website URL").optional().or(z.literal("")).or(z.null()),
  }),
});

export const vendorIdParamSchema = z.object({
  params: z.object({
    id: z.string().regex(/^\d+$/, "Invalid vendor ID").transform(Number),
  }),
});
