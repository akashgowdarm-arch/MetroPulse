import fs from "node:fs/promises";
import path from "node:path";
import mongoose from "mongoose";
import { connectDatabase, disconnectDatabase } from "../../src/config/db.js";
import {
  AuditLogModel,
  AuthActionTokenModel,
  DemandForecastModel,
  DriverAvailabilityModel,
  DriverCurrentLocationModel,
  DriverProfileModel,
  FareEstimateModel,
  FarePolicyVersionModel,
  ForecastModelRecordModel,
  MetroArrivalRecordModel,
  MetroSourceImportModel,
  MetroStationModel,
  MobilityOperatorModel,
  OperatorMembershipModel,
  PickupZoneModel,
  PoolingCapacityHoldModel,
  PoolingCapacityPoolModel,
  PoolingIdempotencyRecordModel,
  PoolingIntentModel,
  PoolingPolicyVersionModel,
  PoolingProposalModel,
  PositioningCommitmentModel,
  PositioningPolicyVersionModel,
  PositioningRecommendationModel,
  RefreshSessionModel,
  StationDemandObservationModel,
  StationSupplySnapshotModel,
  UserModel,
  VehicleModel,
  VerificationDocumentModel,
  ZoneAllocationCounterModel,
  RidePolicyVersionModel,
  RideRequestModel,
  RideModel,
  RideParticipantModel,
  DriverOfferModel,
  PickupConfirmationModel,
  RideEventModel,
  ChatThreadModel,
  ChatMessageModel,
  NotificationModel,
  RideIdempotencyRecordModel,
  CommutePolicyVersionModel,
  ScheduledCommuteModel,
  CommuteOccurrenceModel,
  CommuteExceptionModel,
  CommuteJobLeaseModel,
  CommuteIdempotencyRecordModel,
  DisruptionPolicyVersionModel,
  DisruptionSourceModel,
  ServiceDisruptionModel,
  DisruptionRevisionModel,
  DisruptionAssessmentModel,
  DisruptionAlternativeModel,
  DisruptionJobLeaseModel,
  DisruptionDeliveryModel,
  DisruptionIdempotencyRecordModel,
  DriverAvailabilityIntervalModel,
  AnalyticsMetricDefinitionVersionModel,
  AnalyticsRollupModel,
  AnalyticsJobLeaseModel,
  AnalyticsReconciliationRunModel,
  AnalyticsDataQualityIssueModel,
  SafetyPolicyVersionModel,
  SafetyPreferencesModel,
  TrustedContactModel,
  TripShareGrantModel,
  SafetyAssistanceEventModel,
  SafetyDeliveryModel,
  SafetyReportModel,
  SupportTicketModel,
  SafetyJobLeaseModel,
  SafetyIdempotencyRecordModel,
} from "../../src/models/index.js";
import { clearTestEmailOutbox } from "../../src/services/email.service.js";
import { hashPassword } from "../../src/utils/crypto.js";

import { randomUUID } from "node:crypto";
import { testStorageName } from "../../src/services/storage.service.js";
const fixture = "metropulse_test_" + randomUUID().replaceAll("-", "");
function guardFixture() {
  if (!testStorageName || mongoose.connection.name !== fixture ||
      mongoose.connection.host !== "127.0.0.1") throw new Error("Unsafe fixture connection");
}

export async function connectTestDb(): Promise<void> {
  process.env.NODE_ENV = "test";
  if (!await connectDatabase("mongodb://127.0.0.1:27017/" + fixture + "?directConnection=true"))
    throw new Error("Test database unavailable");
  guardFixture();
  await Promise.all([
    UserModel.syncIndexes(),
    AuthActionTokenModel.syncIndexes(),
    DriverProfileModel.syncIndexes(),
    VehicleModel.syncIndexes(),
    MobilityOperatorModel.syncIndexes(),
    OperatorMembershipModel.syncIndexes(),
    VerificationDocumentModel.syncIndexes(),
    RefreshSessionModel.syncIndexes(),
    AuditLogModel.syncIndexes(),
    MetroStationModel.syncIndexes(),
    PickupZoneModel.syncIndexes(),
    MetroArrivalRecordModel.syncIndexes(),
    MetroSourceImportModel.syncIndexes(),
    StationDemandObservationModel.syncIndexes(),
    DemandForecastModel.syncIndexes(),
    ForecastModelRecordModel.syncIndexes(),
    DriverAvailabilityModel.syncIndexes(),
    DriverCurrentLocationModel.syncIndexes(),
    StationSupplySnapshotModel.syncIndexes(),
    PositioningPolicyVersionModel.syncIndexes(),
    PositioningRecommendationModel.syncIndexes(),
    PositioningCommitmentModel.syncIndexes(),
    ZoneAllocationCounterModel.syncIndexes(),
    FarePolicyVersionModel.syncIndexes(),
    PoolingPolicyVersionModel.syncIndexes(),
    PoolingIntentModel.syncIndexes(),
    PoolingProposalModel.syncIndexes(),
    FareEstimateModel.syncIndexes(),
    PoolingCapacityHoldModel.syncIndexes(),
    PoolingCapacityPoolModel.syncIndexes(),
    PoolingIdempotencyRecordModel.syncIndexes(),
    RidePolicyVersionModel.syncIndexes(),
    RideRequestModel.syncIndexes(),
    RideModel.syncIndexes(),
    RideParticipantModel.syncIndexes(),
    DriverOfferModel.syncIndexes(),
    PickupConfirmationModel.syncIndexes(),
    RideEventModel.syncIndexes(),
    ChatThreadModel.syncIndexes(),
    ChatMessageModel.syncIndexes(),
    NotificationModel.syncIndexes(),
    RideIdempotencyRecordModel.syncIndexes(),
    CommutePolicyVersionModel.syncIndexes(),
    ScheduledCommuteModel.syncIndexes(),
    CommuteOccurrenceModel.syncIndexes(),
    CommuteExceptionModel.syncIndexes(),
    CommuteJobLeaseModel.syncIndexes(),
    CommuteIdempotencyRecordModel.syncIndexes(),
    DisruptionPolicyVersionModel.syncIndexes(),
    DisruptionSourceModel.syncIndexes(),
    ServiceDisruptionModel.syncIndexes(),
    DisruptionRevisionModel.syncIndexes(),
    DisruptionAssessmentModel.syncIndexes(),
    DisruptionAlternativeModel.syncIndexes(),
    DisruptionJobLeaseModel.syncIndexes(),
    DisruptionDeliveryModel.syncIndexes(),
    DisruptionIdempotencyRecordModel.syncIndexes(),
    DriverAvailabilityIntervalModel.syncIndexes(),
    AnalyticsMetricDefinitionVersionModel.syncIndexes(),
    AnalyticsRollupModel.syncIndexes(),
    AnalyticsJobLeaseModel.syncIndexes(),
    AnalyticsReconciliationRunModel.syncIndexes(),
    AnalyticsDataQualityIssueModel.syncIndexes(),
    SafetyPolicyVersionModel.syncIndexes(),
    SafetyPreferencesModel.syncIndexes(),
    TrustedContactModel.syncIndexes(),
    TripShareGrantModel.syncIndexes(),
    SafetyAssistanceEventModel.syncIndexes(),
    SafetyDeliveryModel.syncIndexes(),
    SafetyReportModel.syncIndexes(),
    SupportTicketModel.syncIndexes(),
    SafetyJobLeaseModel.syncIndexes(),
    SafetyIdempotencyRecordModel.syncIndexes(),
  ]);
}

export async function resetTestDb(): Promise<void> {
  guardFixture();
  clearTestEmailOutbox();
  if (mongoose.connection.readyState !== 1) return;
  await Promise.all([
    UserModel.deleteMany({}),
    AuthActionTokenModel.deleteMany({}),
    DriverProfileModel.deleteMany({}),
    VehicleModel.deleteMany({}),
    MobilityOperatorModel.deleteMany({}),
    OperatorMembershipModel.deleteMany({}),
    VerificationDocumentModel.deleteMany({}),
    RefreshSessionModel.deleteMany({}),
    AuditLogModel.deleteMany({}),
    MetroStationModel.deleteMany({}),
    PickupZoneModel.deleteMany({}),
    MetroArrivalRecordModel.deleteMany({}),
    MetroSourceImportModel.deleteMany({}),
    StationDemandObservationModel.deleteMany({}),
    DemandForecastModel.deleteMany({}),
    ForecastModelRecordModel.deleteMany({}),
    DriverAvailabilityModel.deleteMany({}),
    DriverCurrentLocationModel.deleteMany({}),
    StationSupplySnapshotModel.deleteMany({}),
    PositioningPolicyVersionModel.deleteMany({}),
    PositioningRecommendationModel.deleteMany({}),
    PositioningCommitmentModel.deleteMany({}),
    ZoneAllocationCounterModel.deleteMany({}),
    FarePolicyVersionModel.deleteMany({}),
    PoolingPolicyVersionModel.deleteMany({}),
    PoolingIntentModel.deleteMany({}),
    PoolingProposalModel.deleteMany({}),
    FareEstimateModel.deleteMany({}),
    PoolingCapacityHoldModel.deleteMany({}),
    PoolingCapacityPoolModel.deleteMany({}),
    PoolingIdempotencyRecordModel.deleteMany({}),
    RidePolicyVersionModel.deleteMany({}),
    RideRequestModel.deleteMany({}),
    RideModel.deleteMany({}),
    RideParticipantModel.deleteMany({}),
    DriverOfferModel.deleteMany({}),
    PickupConfirmationModel.deleteMany({}),
    RideEventModel.deleteMany({}),
    ChatThreadModel.deleteMany({}),
    ChatMessageModel.deleteMany({}),
    NotificationModel.deleteMany({}),
    RideIdempotencyRecordModel.deleteMany({}),
    CommutePolicyVersionModel.deleteMany({}),
    ScheduledCommuteModel.deleteMany({}),
    CommuteOccurrenceModel.deleteMany({}),
    CommuteExceptionModel.deleteMany({}),
    CommuteJobLeaseModel.deleteMany({}),
    CommuteIdempotencyRecordModel.deleteMany({}),
    DisruptionPolicyVersionModel.deleteMany({}),
    DisruptionSourceModel.deleteMany({}),
    ServiceDisruptionModel.deleteMany({}),
    DisruptionRevisionModel.deleteMany({}),
    DisruptionAssessmentModel.deleteMany({}),
    DisruptionAlternativeModel.deleteMany({}),
    DisruptionJobLeaseModel.deleteMany({}),
    DisruptionDeliveryModel.deleteMany({}),
    DisruptionIdempotencyRecordModel.deleteMany({}),
    DriverAvailabilityIntervalModel.deleteMany({}),
    AnalyticsMetricDefinitionVersionModel.deleteMany({}),
    AnalyticsRollupModel.deleteMany({}),
    AnalyticsJobLeaseModel.deleteMany({}),
    AnalyticsReconciliationRunModel.deleteMany({}),
    AnalyticsDataQualityIssueModel.deleteMany({}),
    SafetyPolicyVersionModel.deleteMany({}),
    SafetyPreferencesModel.deleteMany({}),
    TrustedContactModel.deleteMany({}),
    TripShareGrantModel.deleteMany({}),
    SafetyAssistanceEventModel.deleteMany({}),
    SafetyDeliveryModel.deleteMany({}),
    SafetyReportModel.deleteMany({}),
    SupportTicketModel.deleteMany({}),
    SafetyJobLeaseModel.deleteMany({}),
    SafetyIdempotencyRecordModel.deleteMany({}),
  ]);
}

export async function cleanupTestArtifacts(): Promise<void> {
  guardFixture();
  await mongoose.connection.dropDatabase();
  await disconnectDatabase();
  if (!testStorageName || !/^\.private-test-[a-f0-9-]{36}$/.test(testStorageName)) throw new Error("Unsafe storage");
  const target = path.resolve(process.cwd(), testStorageName);
  if (path.dirname(target) !== process.cwd()) throw new Error("Unsafe storage path");
  await fs.rm(target, { recursive: true, force: true });
}

export async function createSeededAdmin(email = "admin@metropulse.test") {
  const passwordHash = await hashPassword("AdminStrong#2026!");
  return UserModel.create({
    fullName: "Test Platform Admin",
    email,
    passwordHash,
    role: "admin",
    status: "active",
    emailVerified: true,
    preferredLanguage: "en",
  });
}

export function extractCookies(setCookieHeader: string[] | string | undefined): {
  refreshCookie?: string;
  csrfToken?: string;
  cookieHeader: string;
} {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];

  const pairs: string[] = [];
  let refreshCookie: string | undefined;
  let csrfToken: string | undefined;

  for (const raw of list) {
    const first = raw.split(";")[0];
    pairs.push(first);
    if (first.startsWith("mp_refresh_token=")) {
      refreshCookie = first.slice("mp_refresh_token=".length);
    }
    if (first.startsWith("mp_csrf_token=")) {
      csrfToken = first.slice("mp_csrf_token=".length);
    }
  }

  return {
    refreshCookie,
    csrfToken,
    cookieHeader: pairs.join("; "),
  };
}
