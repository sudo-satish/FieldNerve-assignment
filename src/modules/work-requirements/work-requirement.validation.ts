import { z } from "zod";

export const createWorkRequirementSchema = z.object({
  body: z.object({
    title: z.string({ message: "Title is required" }).min(3, "Title must be at least 3 characters"),
    category: z.string({ message: "Category is required" }).min(1, "Category is required"),
    location: z.string({ message: "Location is required" }).min(1, "Location is required"),
    estimatedValue: z.number({ message: "Estimated value must be a number" }).positive("Estimated value must be a positive number"),
    priority: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"], {
      message: "Invalid priority. Allowed: LOW, MEDIUM, HIGH, CRITICAL",
    }),
    expectedStartDate: z.string({ message: "Expected start date is required" }).refine((val) => {
      const date = new Date(val);
      return !isNaN(date.getTime());
    }, { message: "Invalid date format" }).transform((val) => new Date(val)),
  }),
});

export const updateWorkRequirementSchema = z.object({
  body: z.object({
    title: z.string().min(3, "Title must be at least 3 characters").optional(),
    category: z.string().min(1).optional(),
    location: z.string().min(1).optional(),
    estimatedValue: z.number().positive("Estimated value must be a positive number").optional(),
    priority: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).optional(),
    expectedStartDate: z.string().refine((val) => {
      const date = new Date(val);
      return !isNaN(date.getTime());
    }, { message: "Invalid date format" }).transform((val) => new Date(val)).optional(),
  }),
});

export const workRequirementIdParamSchema = z.object({
  params: z.object({
    id: z.string().regex(/^\d+$/, "Invalid work requirement ID").transform(Number),
  }),
});
