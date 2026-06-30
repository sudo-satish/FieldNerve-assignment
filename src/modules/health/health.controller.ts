import { Request, Response } from "express";

export class HealthController {
  check = (_req: Request, res: Response): Response => {
    return res.status(200).json({ status: "ok" });
  };
}
