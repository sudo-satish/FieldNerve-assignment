import { Request, Response, NextFunction } from "express";
import { ZodTypeAny, ZodError } from "zod";

export const validate = (schema: ZodTypeAny) => {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = (await schema.parseAsync({
        body: req.body,
        query: req.query,
        params: req.params,
      })) as any;

      // Replace request data with parsed/coerced values only if they were part of the schema
      if ("body" in parsed) {
        req.body = parsed.body;
      }
      if ("query" in parsed) {
        req.query = parsed.query;
      }
      if ("params" in parsed) {
        req.params = parsed.params;
      }

      return next();
    } catch (error) {
      if (error instanceof ZodError) {
        return res.status(400).json({
          message: "Validation failed",
          errors: error.issues.map((issue) => ({
            field: issue.path.length > 1 ? issue.path.slice(1).join(".") : issue.path[0] || "request",
            message: issue.message,
          })),
        });
      }
      return next(error);
    }
  };
};
