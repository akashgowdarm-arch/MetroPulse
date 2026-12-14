import mongoose from "mongoose";
import { AppError } from "../../middleware/errorHandler.js";
import { DisruptionDeliveryModel } from "../../models/DisruptionDelivery.model.js";
import { DisruptionJobLeaseModel } from "../../models/DisruptionJobLease.model.js";
import { DisruptionPolicyVersionModel } from "../../models/DisruptionPolicyVersion.model.js";
import { DisruptionRevisionModel } from "../../models/DisruptionRevision.model.js";
import { DriverOfferModel } from "../../models/DriverOffer.model.js";
import { DriverProfileModel } from "../../models/DriverProfile.model.js";
import { MobilityOperatorModel } from "../../models/MobilityOperator.model.js";
import { OperatorMembershipModel } from "../../models/OperatorMembership.model.js";
import { PositioningCommitmentModel } from "../../models/PositioningCommitment.model.js";
import { ServiceDisruptionModel } from "../../models/ServiceDisruption.model.js";
import { VehicleModel } from "../../models/Vehicle.model.js";
import { recordAuditLog } from "../../services/audit.service.js";
import {
  getPublishedEffectiveDisruptions,
  getPublicCorridorDisruptionOverview,
} from "./disruptionIngestion.service.js";
import {
  assertRealDisruptionGateOrThrow,
  ensureDefaultDisruptionSources,
  evaluateRealDisruptionGate,
  getOrCreateActiveDisruptionPolicy,
} from "./disruptionPolicy.service.js";

export async function getPhase11HandoffContract() {
  const gate = await evaluateRealDisruptionGate();
  return {
    contractVersion: "phase10-to-phase11/v1",
    phaseProduced: 10,
    phaseConsumedBy: 11,
    purpose:
      "Versioned analytics handoff contract exposing disruption lifecycle counts, provenance isolation, station/zone impact attribution, and alternative review outcomes without implying commercial revenue or guaranteed savings.",
    dataMode: gate.effectiveMode,
    realOperationalEnabled: gate.allowed,
    policyVersion: gate.policyVersion,
    telemetryEventFields: [
      "disruptionCode",
      "dataMode",
      "provenance",
      "incidentType",
      "verificationStatus",
      "lifecycleState",
      "corridorId",
      "affectedStationCodes",
      "restrictedPickupZoneCodes",
      "effectiveStartUtc",
      "effectiveEndUtc",
      "estimatedImpactLevel",
    ],
    analyticsSafetyRules: [
      "Phase 11 analytics MUST partition dataMode='SIMULATED' metrics strictly from REAL informational notices.",
      "Unverified or expired notices MUST NOT be counted as confirmed BMRCL outage duration without resolution provenance.",
      "No financial surcharge or simulated tariff may be reported as real commercial revenue.",
    ],
  };
}

export async function getDriverDisruptionAdvisories(
  userId: string | mongoose.Types.ObjectId,
  nowUtc: Date = new Date()
) {
  const gate = await evaluateRealDisruptionGate();
  const [driverProfile, activeCommitment, pendingOffers, overview] = await Promise.all([
    DriverProfileModel.findOne({ userId }).lean(),
    PositioningCommitmentModel.findOne({ userId, active: true }).lean(),
    DriverOfferModel.find({ driverUserId: userId, active: true, status: "pending" }).lean(),
    getPublicCorridorDisruptionOverview({ nowUtc }),
  ]);

  const simActive = overview.simulatedActiveDisruptions;
  const affectedStations = new Set(
    simActive.flatMap((d) => d.affectedStationCodes.map((s) => s.toUpperCase()))
  );
  const restrictedZones = new Set(
    simActive.flatMap((d) => d.restrictedPickupZoneCodes.map((z) => z.toUpperCase()))
  );

  const commitmentImpacted =
    activeCommitment &&
    (affectedStations.has(activeCommitment.stationCode.toUpperCase()) ||
      restrictedZones.has(activeCommitment.zoneCode.toUpperCase()));

  const impactedOfferCount = pendingOffers.filter(
    (o) =>
      affectedStations.has(o.pickupStationCode.toUpperCase()) ||
      restrictedZones.has(o.pickupZoneCode.toUpperCase())
  ).length;

  return {
    dataMode: gate.effectiveMode,
    isSimulated: true,
    realOperationalGate: gate,
    preferredStations: driverProfile?.preferredStations ?? [],
    activeCommitmentAdvisory: activeCommitment
      ? {
          commitmentId: String(activeCommitment._id),
          stationCode: activeCommitment.stationCode,
          zoneCode: activeCommitment.zoneCode,
          impactedBySimulatedDisruption: Boolean(commitmentImpacted),
          penaltyFreeCancelAvailable: Boolean(commitmentImpacted),
        }
      : null,
    impactedPendingOffersCount: impactedOfferCount,
    simulatedActiveDisruptions: simActive,
    informationalRealNotices: overview.informationalRealNotices,
    realFeedStatus: overview.realFeedStatus,
    disclaimer:
      "Disruption advisories are informational planning alerts in SIMULATED mode; drivers remain autonomous and are never forced to reposition.",
  };
}

export async function getOperatorDisruptionsOverview(
  operatorId: string,
  callerUserId: string | mongoose.Types.ObjectId,
  nowUtc: Date = new Date()
) {
  if (!mongoose.Types.ObjectId.isValid(operatorId)) {
    throw new AppError("Invalid operator ID.", 400, "INVALID_OPERATOR_ID");
  }
  const op = await MobilityOperatorModel.findById(operatorId).lean();
  if (!op) throw new AppError("Mobility operator not found.", 404, "OPERATOR_NOT_FOUND");

  // Double-check strict org isolation (owner or active membership)
  const isOwner = String(op.ownerUserId) === String(callerUserId);
  if (!isOwner) {
    const member = await OperatorMembershipModel.findOne({
      operatorId: op._id,
      userId: callerUserId,
      status: "active",
    }).lean();
    if (!member) {
      throw new AppError("Forbidden organization access.", 403, "FORBIDDEN_OPERATOR");
    }
  }

  const [fleetDrivers, fleetVehicles, overview] = await Promise.all([
    DriverProfileModel.find({ operatorId: op._id }).select("_id").lean(),
    VehicleModel.countDocuments({ operatorId: op._id, operationalStatus: "active" }),
    getPublicCorridorDisruptionOverview({ nowUtc }),
  ]);

  const driverIds = fleetDrivers.map((d) => d._id);
  const activeCommitments =
    driverIds.length > 0
      ? await PositioningCommitmentModel.find({
          driverProfileId: { $in: driverIds },
          active: true,
          dataMode: "SIMULATED",
        })
          .select("stationCode zoneCode allocatedSeats")
          .lean()
      : [];

  const disruptedStationSet = new Set(
    overview.simulatedActiveDisruptions.flatMap((d) =>
      d.affectedStationCodes.map((s) => s.toUpperCase())
    )
  );
  const affectedFleetCommitments = activeCommitments.filter((c) =>
    disruptedStationSet.has(c.stationCode.toUpperCase())
  ).length;

  return {
    operatorId: String(op._id),
    organizationName: op.organizationName,
    dataMode: "SIMULATED",
    fleetActiveVehicles: fleetVehicles,
    activeSimulatedCommitments: activeCommitments.length,
    commitmentsAtDisruptedStations: affectedFleetCommitments,
    waitEstimateAvailable: false,
    simulatedActiveDisruptions: overview.simulatedActiveDisruptions,
    informationalRealNotices: overview.informationalRealNotices,
    realFeedStatus: overview.realFeedStatus,
    note: "Organization-scoped aggregate summary only; no unrelated operator fleet data exposed.",
  };
}

export async function getAdminDisruptionDiagnostics(nowUtc: Date = new Date()) {
  const [policy, sources, gate, allDisruptions, leases, deliveries, revisions] =
    await Promise.all([
      getOrCreateActiveDisruptionPolicy(),
      ensureDefaultDisruptionSources(),
      evaluateRealDisruptionGate(),
      ServiceDisruptionModel.find({})
        .sort({ createdAt: -1 })
        .limit(40)
        .lean(),
      DisruptionJobLeaseModel.find({}).lean(),
      DisruptionDeliveryModel.find({}).sort({ createdAt: -1 }).limit(20).lean(),
      DisruptionRevisionModel.find({}).sort({ createdAt: -1 }).limit(20).lean(),
    ]);

  const byState: Record<string, number> = {};
  for (const d of allDisruptions) {
    byState[d.lifecycleState] = (byState[d.lifecycleState] ?? 0) + 1;
  }

  return {
    asOfUtc: nowUtc.toISOString(),
    gate,
    activePolicy: policy,
    sources,
    lifecycleBreakdown: byState,
    conflictCount: allDisruptions.filter((d) => d.conflictFlag).length,
    disruptions: allDisruptions.map((d) => ({
      ...d,
      _id: String(d._id),
      sourceId: String(d.sourceId),
    })),
    workerLeases: leases,
    recentDeliveries: deliveries,
    recentRevisions: revisions,
  };
}

export async function updateAdminDisruptionPolicy(params: {
  adminUserId: string;
  allowRealOperational?: boolean;
  maxAlternativesPerQuery?: number;
  staleNoticeMinutes?: number;
  notes?: string;
  correlationId?: string;
}) {
  if (params.allowRealOperational === true) {
    await assertRealDisruptionGateOrThrow();
  }

  const current = await getOrCreateActiveDisruptionPolicy();
  const nextVersionTag = `disruption-policy-v${Date.now().toString(36)}`;
  await DisruptionPolicyVersionModel.updateMany({ active: true }, { $set: { active: false } });

  const created = await DisruptionPolicyVersionModel.create({
    versionTag: nextVersionTag,
    active: true,
    allowRealOperational: params.allowRealOperational ?? false,
    corridorIds: current.corridorIds,
    maxAlternativesPerQuery:
      params.maxAlternativesPerQuery ?? current.maxAlternativesPerQuery,
    staleNoticeMinutes: params.staleNoticeMinutes ?? current.staleNoticeMinutes,
    maxPollRetriesBeforeUnknown: current.maxPollRetriesBeforeUnknown,
    conflictResolutionDefault: current.conflictResolutionDefault,
    fallbackDistanceMode: current.fallbackDistanceMode,
    autoSupersedeOnHigherAuthority: current.autoSupersedeOnHigherAuthority,
    createdByAdminId: new mongoose.Types.ObjectId(params.adminUserId),
    notes: params.notes ?? current.notes,
  });

  await recordAuditLog({
    actorUserId: params.adminUserId,
    actorRole: "admin",
    actionType: "ADMIN_DISRUPTION_POLICY_UPDATED",
    targetResource: "DisruptionPolicyVersions",
    targetId: String(created._id),
    safeMetadata: {
      versionTag: created.versionTag,
      allowRealOperational: created.allowRealOperational,
      maxAlternativesPerQuery: created.maxAlternativesPerQuery,
    },
    correlationId: params.correlationId,
    result: "success",
  });

  return created;
}

export async function getStationDisruptionStatus(
  stationCode: string,
  dataMode: "SIMULATED" | "REAL" = "SIMULATED",
  nowUtc: Date = new Date()
) {
  const code = stationCode.trim().toUpperCase();
  const [simDisruptions, realNotices] = await Promise.all([
    dataMode === "SIMULATED"
      ? getPublishedEffectiveDisruptions({ dataMode: "SIMULATED", atUtc: nowUtc })
      : Promise.resolve([]),
    getPublishedEffectiveDisruptions({ dataMode: "REAL", atUtc: nowUtc }),
  ]);

  const filterStation = (list: typeof simDisruptions) =>
    list.filter(
      (d) =>
        d.affectedStationCodes.includes(code) ||
        d.affectedSegments.some(
          (s) => s.fromStationCode === code || s.toStationCode === code
        )
    );

  return {
    stationCode: code,
    asOfUtc: nowUtc.toISOString(),
    simulatedImpacts: filterStation(simDisruptions),
    informationalRealNotices: filterStation(realNotices),
    realStatusNote:
      filterStation(realNotices).length > 0
        ? "Informational official notice applies to this station."
        : "No reviewed notice for this station; live BMRCL alert feed is unavailable (unknown).",
  };
}
