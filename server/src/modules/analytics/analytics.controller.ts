import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { AppError } from "../../middleware/errorHandler.js";
import {
  ANALYTICS_DEFINITION_VERSION,
  ensureMetricDefinitionsSynced,
  METRIC_DEFINITIONS,
} from "./metricDictionary.service.js";
import { reconcileAnalyticsWindow } from "./analyticsReconciliation.service.js";
import {
  exportDriverAnalyticsCsv,
  exportOperatorAnalyticsCsv,
  getAdminAnalyticsOverview,
  getAdminDataQualityReport,
  getAdminPilotReadinessReport,
  getDriverAnalyticsFareActivity,
  getDriverAnalyticsPositioning,
  getDriverAnalyticsRides,
  getDriverAnalyticsSummary,
  getDriverAnalyticsTrends,
  getOperatorAnalyticsFleet,
  getOperatorAnalyticsStations,
  getOperatorAnalyticsSummary,
  getOperatorAnalyticsTrends,
  getPhase12HandoffContract,
} from "./analyticsQuery.service.js";

const querySchema = z
  .object({
    dataMode: z.enum(["SIMULATED", "REAL"]).default("SIMULATED"),
    days: z.coerce.number().int().min(1).max(90).optional(),
    startDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    endDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    granularity: z.enum(["day", "week"]).optional(),
    stationCode: z.string().trim().min(2).max(24).toUpperCase().optional(),
    horizonMinutes: z.coerce
      .number()
      .refine((v) => v === 5 || v === 15 || v === 30)
      .optional(),
    comparePrevious: z
      .enum(["true", "false"])
      .optional()
      .transform((v) => v === "true"),
    page: z.coerce.number().int().min(1).max(500).optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
  })
  .strict();

const reconcileBodySchema = z
  .object({
    dataMode: z.enum(["SIMULATED", "REAL", "ALL"]).default("SIMULATED"),
    days: z.coerce.number().int().min(1).max(90).default(7),
    startDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    endDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    dryRun: z.boolean().default(true),
    reason: z.string().trim().min(5).max(240),
  })
  .strict();

function parseAnalyticsQuery(req: Request) {
  const parsed = querySchema.safeParse(req.query);
  if (!parsed.success) {
    throw new AppError(
      `Invalid analytics query parameters: ${JSON.stringify(parsed.error.flatten().fieldErrors)}`,
      400,
      "INVALID_ANALYTICS_QUERY"
    );
  }
  return parsed.data as {
    dataMode: "SIMULATED" | "REAL";
    days?: number;
    startDate?: string;
    endDate?: string;
    granularity?: "day" | "week";
    stationCode?: string;
    horizonMinutes?: 5 | 15 | 30;
    comparePrevious?: boolean;
    page?: number;
    limit?: number;
  };
}

export async function getDefinitions(
  _req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    await ensureMetricDefinitionsSynced();
    res.json({
      definitionVersion: ANALYTICS_DEFINITION_VERSION,
      timezone: "Asia/Kolkata",
      definitions: METRIC_DEFINITIONS,
    });
  } catch (err) {
    next(err);
  }
}

export function getPhase12Contract(
  _req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    res.json(getPhase12HandoffContract());
  } catch (err) {
    next(err);
  }
}

export async function getDriverSummary(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const q = parseAnalyticsQuery(req);
    res.json(await getDriverAnalyticsSummary(String(req.authUser!._id), q));
  } catch (err) {
    next(err);
  }
}

export async function getDriverTrends(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const q = parseAnalyticsQuery(req);
    res.json(await getDriverAnalyticsTrends(String(req.authUser!._id), q));
  } catch (err) {
    next(err);
  }
}

export async function getDriverRides(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const q = parseAnalyticsQuery(req);
    res.json(await getDriverAnalyticsRides(String(req.authUser!._id), q));
  } catch (err) {
    next(err);
  }
}

export async function getDriverPositioning(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const q = parseAnalyticsQuery(req);
    res.json(await getDriverAnalyticsPositioning(String(req.authUser!._id), q));
  } catch (err) {
    next(err);
  }
}

export async function getDriverFareActivity(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const q = parseAnalyticsQuery(req);
    res.json(await getDriverAnalyticsFareActivity(String(req.authUser!._id), q));
  } catch (err) {
    next(err);
  }
}

export async function exportDriverCsv(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const q = parseAnalyticsQuery(req);
    const { filename, csv } = await exportDriverAnalyticsCsv({
      userId: String(req.authUser!._id),
      ...q,
    });
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.status(200).send(csv);
  } catch (err) {
    next(err);
  }
}

export async function getOperatorSummary(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const q = parseAnalyticsQuery(req);
    res.json(
      await getOperatorAnalyticsSummary(String(req.params.id), String(req.authUser!._id), q)
    );
  } catch (err) {
    next(err);
  }
}

export async function getOperatorFleet(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const q = parseAnalyticsQuery(req);
    res.json(
      await getOperatorAnalyticsFleet(String(req.params.id), String(req.authUser!._id), q)
    );
  } catch (err) {
    next(err);
  }
}

export async function getOperatorStations(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const q = parseAnalyticsQuery(req);
    res.json(
      await getOperatorAnalyticsStations(String(req.params.id), String(req.authUser!._id), q)
    );
  } catch (err) {
    next(err);
  }
}

export async function getOperatorTrends(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const q = parseAnalyticsQuery(req);
    res.json(
      await getOperatorAnalyticsTrends(String(req.params.id), String(req.authUser!._id), q)
    );
  } catch (err) {
    next(err);
  }
}

export async function exportOperatorCsv(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const q = parseAnalyticsQuery(req);
    const { filename, csv } = await exportOperatorAnalyticsCsv({
      operatorId: String(req.params.id),
      userId: String(req.authUser!._id),
      role: req.authUser!.role,
      ...q,
    });
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.status(200).send(csv);
  } catch (err) {
    next(err);
  }
}

export async function getAdminOverview(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const q = parseAnalyticsQuery(req);
    res.json(await getAdminAnalyticsOverview(q));
  } catch (err) {
    next(err);
  }
}

export async function getAdminDataQuality(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const q = parseAnalyticsQuery(req);
    res.json(await getAdminDataQualityReport(q));
  } catch (err) {
    next(err);
  }
}

export async function getAdminPilotReadiness(
  _req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    res.json(await getAdminPilotReadinessReport());
  } catch (err) {
    next(err);
  }
}

export async function postAdminReconcile(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const parsed = reconcileBodySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        `Invalid reconciliation request: ${JSON.stringify(parsed.error.flatten().fieldErrors)}`,
        400,
        "INVALID_RECONCILE_INPUT"
      );
    }
    const result = await reconcileAnalyticsWindow({
      ...parsed.data,
      triggeredByUserId: String(req.authUser!._id),
      triggerType: parsed.data.dryRun ? "admin_dry_run" : "admin_execute",
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
}
