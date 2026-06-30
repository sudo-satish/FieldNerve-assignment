import { z } from "zod";

export const createUserSchema = z.object({
  body: z.object({
    name: z.string({ message: "Name is required" }).min(1, "Name is required"),
    email: z.string({ message: "Email is required" }).email("Invalid email format"),
    password: z.string().min(6, "Password must be at least 6 characters").optional(),
  }),
});

export const userIdParamSchema = z.object({
  params: z.object({
    id: z.string().regex(/^\d+$/, "Invalid user ID").transform(Number),
  }),
});
