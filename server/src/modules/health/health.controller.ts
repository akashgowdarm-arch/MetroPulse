import type { NextFunction, Request, Response } from "express";
import { getSystemHealth } from "./health.service.js";

export async function getHealth(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const report = await getSystemHealth();
    res.status(200).json(report);
  } catch (error) {
    next(error);
  }
}
