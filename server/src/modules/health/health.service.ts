import { getDatabaseName, getDatabaseState, pingDatabase } from "../../config/db.js";
import { env } from "../../config/env.js";

export type DependencyStatus = "connected" | "disconnected" | "degraded" | "unavailable";

export interface HealthReport {
  status: "ok" | "degraded";
  service: string;
  version: string;
  environment: string;
  timestamp: string;
  uptimeSeconds: number;
  dataMode: string;
  demoMode: boolean;
  dependencies: {
    database: {
      status: DependencyStatus;
      name: string;
    };
    mlService: {
      status: DependencyStatus;
      modelLoaded: boolean;
    };
  };
}

interface MlHealthPayload {
  status?: string;
  model_loaded?: boolean;
}

async function checkMlServiceHealth(): Promise<{
  status: DependencyStatus;
  modelLoaded: boolean;
}> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 1500);

  try {
    const headers: Record<string, string> = {};
    if (env.ML_SERVICE_AUTH_TOKEN) {
      headers["X-Service-Token"] = env.ML_SERVICE_AUTH_TOKEN;
    }

    const response = await fetch(`${env.ML_SERVICE_URL}/health`, {
      method: "GET",
      headers,
      signal: controller.signal,
    });

    if (!response.ok) {
      return { status: "degraded", modelLoaded: false };
    }

    const payload = (await response.json()) as MlHealthPayload;
    return {
      status: payload.status === "ok" ? "connected" : "degraded",
      modelLoaded: Boolean(payload.model_loaded),
    };
  } catch {
    return { status: "unavailable", modelLoaded: false };
  } finally {
    clearTimeout(timeout);
  }
}

export async function getSystemHealth(): Promise<HealthReport> {
  const dbState = getDatabaseState();
  const dbPingOk = dbState === "connected" ? await pingDatabase() : false;
  const databaseStatus: DependencyStatus = dbPingOk
    ? "connected"
    : dbState === "connected"
      ? "degraded"
      : "disconnected";

  const mlService = await checkMlServiceHealth();

  // Backend is healthy ("ok") if DB is connected; ML service is optional in Phase 1.
  const overallStatus: "ok" | "degraded" =
    databaseStatus === "connected" ? "ok" : "degraded";

  return {
    status: overallStatus,
    service: "metropulse-api",
    version: "0.1.0",
    environment: env.NODE_ENV,
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
    dataMode: env.METRO_DATA_MODE,
    demoMode: env.DEMO_MODE,
    dependencies: {
      database: {
        status: databaseStatus,
        name: getDatabaseName(),
      },
      mlService,
    },
  };
}
