export type DependencyStatus = "connected" | "disconnected" | "degraded" | "unavailable";

export interface HealthResponse {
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
