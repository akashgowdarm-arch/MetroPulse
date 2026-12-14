/**
 * Phase 1 Modular Monolith Boundary Contracts.
 * Concrete business logic is intentionally deferred to Phases 2–12.
 */

export type UserRole = "passenger" | "driver" | "operator" | "admin";

export type DataProvenance =
  | "live"
  | "scheduled"
  | "estimated"
  | "historical"
  | "simulated";

export interface AuthModuleContract {
  registerUser(input: { email: string; role: Exclude<UserRole, "admin"> }): Promise<void>;
  authenticate(email: string, password: string): Promise<{ accessToken: string }>;
  revokeSession(sessionId: string): Promise<void>;
}

export interface MetroIntelligenceContract {
  listCorridorStations(line?: string): Promise<Array<{ stationId: string; name: string }>>;
  getArrivalSchedule(stationId: string): Promise<{ provenance: DataProvenance }>;
}

export interface DemandForecastingContract {
  requestStationForecast(stationId: string, horizonMinutes: 5 | 15 | 30): Promise<{
    stationId: string;
    provenance: DataProvenance;
    modelReady: boolean;
  }>;
}

export interface DriverPositioningContract {
  computeRecommendations(driverId: string): Promise<Array<{
    stationId: string;
    confidence: number;
    optional: true;
  }>>;
}

export interface RideManagementContract {
  createRideRequest(passengerId: string, stationId: string): Promise<{ requestId: string }>;
}

export interface MicroPoolingContract {
  evaluateCompatibility(requestIds: string[]): Promise<{ compatible: boolean; score: number }>;
}

export interface ScheduledCommuteContract {
  registerRecurringCommute(passengerId: string): Promise<{ commuteId: string }>;
}

export interface GeospatialContract {
  findNearbyDrivers(lng: number, lat: number, radiusMeters: number): Promise<string[]>;
}

export interface RealtimeCommunicationContract {
  emitRideStatusUpdate(rideId: string, status: string): void;
}

export interface MobilityOperatorContract {
  listFleetDrivers(operatorId: string): Promise<string[]>;
}

export interface AnalyticsContract {
  summarizePilotMetrics(windowDays: number): Promise<{ observed: boolean; periodDays: number }>;
}

export interface TrustAndSafetyContract {
  submitSafetyReport(reporterId: string, rideId: string): Promise<{ reportId: string }>;
}

export interface AdministrationContract {
  recordAuditEvent(actorId: string, action: string): Promise<void>;
}
