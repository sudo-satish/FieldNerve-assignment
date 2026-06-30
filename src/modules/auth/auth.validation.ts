import { z } from "zod";

export const registerSchema = z.object({
  body: z.object({
    name: z.string({ message: "Name is required" }).min(1, "Name is required"),
    email: z.string({ message: "Email is required" }).email("Invalid email format"),
    password: z.string({ message: "Password is required" }).min(6, "Password must be at least 6 characters"),
  }),
});

export const loginSchema = z.object({
  body: z.object({
    email: z.string({ message: "Email is required" }).email("Invalid email format"),
    password: z.string({ message: "Password is required" }).min(1, "Password is required"),
  }),
});

export const refreshSchema = z.object({
  body: z.object({
    refreshToken: z.string({ message: "Refresh token is required" }).min(1, "Refresh token is required"),
  }),
});
