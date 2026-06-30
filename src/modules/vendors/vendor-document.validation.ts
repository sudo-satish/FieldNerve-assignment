import { z } from "zod";

export const createDocumentSchema = z.object({
  body: z.object({
    documentType: z.string({ message: "Document type is required" }).min(1, "Document type is required"),
    documentNumber: z.string().optional().or(z.null()),
    status: z.enum(["PENDING", "VERIFIED", "EXPIRED", "REJECTED"]).default("PENDING").optional(),
    expiryDate: z.string().datetime({ message: "Invalid expiry date format" })
      .transform((val) => new Date(val))
      .optional()
      .or(z.literal(""))
      .or(z.null()),
    fileName: z.string().optional().or(z.null()),
    fileUrl: z.string().url("Invalid file URL").optional().or(z.literal("")).or(z.null()),
  }),
});

export const updateDocumentSchema = z.object({
  body: z.object({
    documentType: z.string().min(1).optional(),
    documentNumber: z.string().optional().or(z.null()),
    status: z.enum(["PENDING", "VERIFIED", "EXPIRED", "REJECTED"]).optional(),
    expiryDate: z.string().datetime({ message: "Invalid expiry date format" })
      .transform((val) => new Date(val))
      .optional()
      .or(z.literal(""))
      .or(z.null()),
    fileName: z.string().optional().or(z.null()),
    fileUrl: z.string().url("Invalid file URL").optional().or(z.literal("")).or(z.null()),
  }),
});

export const vendorDocumentIdParamSchema = z.object({
  params: z.object({
    vendorId: z.string().regex(/^\d+$/, "Invalid vendor ID").transform(Number),
    id: z.string().regex(/^\d+$/, "Invalid document ID").transform(Number).optional(),
  }),
});
