import mongoose from "mongoose";
import { AnalyticsDataQualityIssueModel } from "../../models/AnalyticsDataQualityIssue.model.js";
import { CommuteOccurrenceModel } from "../../models/CommuteOccurrence.model.js";
import { DemandForecastModel } from "../../models/DemandForecast.model.js";
import { DisruptionAssessmentModel } from "../../models/DisruptionAssessment.model.js";
import { DisruptionDeliveryModel } from "../../models/DisruptionDelivery.model.js";
import { DriverAvailabilityIntervalModel } from "../../models/DriverAvailabilityInterval.model.js";
import { DriverOfferModel } from "../../models/DriverOffer.model.js";
import { DriverProfileModel } from "../../models/DriverProfile.model.js";
import { OperatorMembershipModel } from "../../models/OperatorMembership.model.js";
import { PoolingIntentModel } from "../../models/PoolingIntent.model.js";
import { PositioningCommitmentModel } from "../../models/PositioningCommitment.model.js";
import { PositioningRecommendationModel } from "../../models/PositioningRecommendation.model.js";
import { RideModel } from "../../models/Ride.model.js";
import { RideParticipantModel } from "../../models/RideParticipant.model.js";
import { RideRequestModel } from "../../models/RideRequest.model.js";
import { ServiceDisruptionModel } from "../../models/ServiceDisruption.model.js";
import { StationDemandObservationModel } from "../../models/StationDemandObservation.model.js";
import type {
  AvailabilitySegmentInput,
  CommuteOccurrenceInput,
  DetectedQualityIssue,
  DisruptionAssessmentInput,
  DisruptionDeliveryInput,
  DisruptionInput,
  DriverOfferInput,
  ForecastEvalPairInput,
  PoolingIntentInput,
  PositioningCommitmentInput,
  PositioningRecInput,
  RideParticipantInput,
  RideRecordInput,
  RideRequestInput,
} from "./analyticsReducers.service.js";

export type AnalyticsDataMode = "SIMULATED" | "REAL";

export interface LoadedAnalyticsDataset {
  segments: AvailabilitySegmentInput[];
  rides: RideRecordInput[];
  participants: RideParticipantInput[];
  requests: RideRequestInput[];
  offers: DriverOfferInput[];
  intents: PoolingIntentInput[];
  recommendations: PositioningRecInput[];
  commitments: PositioningCommitmentInput[];
  commuteOccurrences: CommuteOccurrenceInput[];
  disruptions: DisruptionInput[];
  disruptionAssessments: DisruptionAssessmentInput[];
  disruptionDeliveries: DisruptionDeliveryInput[];
  forecastPairs: ForecastEvalPairInput[];
  sourceWatermarkUtc: Date;
}

export async function recordQualityIssues(
  dataMode: AnalyticsDataMode,
  issues: DetectedQualityIssue[],
  nowUtc: Date = new Date()
): Promise<number> {
  if (issues.length === 0) return 0;
  const grouped = new Map<
    string,
    { issueType: DetectedQualityIssue["issueType"]; sourceCollection: string; count: number; summary: string }
  >();
  for (const iss of issues) {
    const key = `${dataMode}:${iss.sourceCollection}:${iss.issueType}`;
    const existing = grouped.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      grouped.set(key, {
        issueType: iss.issueType,
        sourceCollection: iss.sourceCollection,
        count: 1,
        summary: iss.summary,
      });
    }
  }

  let touched = 0;
  for (const [dedupKey, g] of grouped.entries()) {
    await AnalyticsDataQualityIssueModel.findOneAndUpdate(
      { dedupKey },
      {
        $set: {
          dataMode,
          issueType: g.issueType,
          severity: g.issueType === "negative_duration" ? "high" : "warning",
          sourceCollection: g.sourceCollection,
          sampleCount: g.count,
          summary: g.summary.slice(0, 320),
          lastSeenAtUtc: nowUtc,
          resolved: false,
        },
        $setOnInsert: {
          firstSeenAtUtc: nowUtc,
        },
      },
      { upsert: true }
    );
    touched += 1;
  }
  return touched;
}

export async function loadDriverDataset(params: {
  driverProfileId: mongoose.Types.ObjectId;
  driverUserId: mongoose.Types.ObjectId;
  dataMode: AnalyticsDataMode;
  windowStartUtc: Date;
  windowEndUtc: Date;
  stationCode?: string;
}): Promise<LoadedAnalyticsDataset> {
  const rideFilter: Record<string, unknown> = {
    driverProfileId: params.driverProfileId,
    dataMode: params.dataMode,
    assignedAtUtc: { $lt: params.windowEndUtc },
    $or: [
      { completedAtUtc: { $gte: params.windowStartUtc } },
      { cancelledAtUtc: { $gte: params.windowStartUtc } },
      { interruptedAtUtc: { $gte: params.windowStartUtc } },
      { assignedAtUtc: { $gte: params.windowStartUtc } },
    ],
  };
  if (params.stationCode) rideFilter.pickupStationCode = params.stationCode;

  const [intervalDocs, rideDocs, offerDocs, recDocs, commDocs] = await Promise.all([
    DriverAvailabilityIntervalModel.find({
      driverProfileId: params.driverProfileId,
      dataMode: params.dataMode,
      startedAtUtc: { $lt: params.windowEndUtc },
      $or: [
        { endedAtUtc: null },
        { endedAtUtc: { $gte: params.windowStartUtc } },
      ],
    })
      .sort({ startedAtUtc: 1 })
      .limit(5000)
      .lean(),
    RideModel.find(rideFilter).sort({ assignedAtUtc: -1 }).limit(3000).lean(),
    DriverOfferModel.find({
      driverProfileId: params.driverProfileId,
      dataMode: params.dataMode,
      createdAt: { $gte: params.windowStartUtc, $lt: params.windowEndUtc },
    })
      .limit(4000)
      .lean(),
    PositioningRecommendationModel.find({
      driverProfileId: params.driverProfileId,
      dataMode: params.dataMode,
      originUtc: { $gte: params.windowStartUtc, $lt: params.windowEndUtc },
    })
      .limit(4000)
      .lean(),
    PositioningCommitmentModel.find({
      driverProfileId: params.driverProfileId,
      dataMode: params.dataMode,
      acceptedAtUtc: { $gte: params.windowStartUtc, $lt: params.windowEndUtc },
      ...(params.stationCode ? { stationCode: params.stationCode } : {}),
    })
      .limit(4000)
      .lean(),
  ]);

  const rideIds = rideDocs.map((r) => r._id);
  const reqIds = rideDocs.map((r) => r.rideRequestId);

  const [participantDocs, reqDocs] =
    rideIds.length > 0
      ? await Promise.all([
          RideParticipantModel.find({
            rideId: { $in: rideIds },
            dataMode: params.dataMode,
          }).lean(),
          RideRequestModel.find({
            _id: { $in: reqIds },
            dataMode: params.dataMode,
          }).lean(),
        ])
      : [[], []];

  const watermarkMs = Math.max(
    params.windowStartUtc.getTime(),
    ...intervalDocs.map((i) => new Date(i.updatedAt).getTime()),
    ...rideDocs.map((r) => new Date(r.updatedAt).getTime())
  );

  return {
    segments: intervalDocs.map((i) => ({
      id: String(i._id),
      driverProfileId: String(i.driverProfileId),
      operatorId: i.operatorId ? String(i.operatorId) : null,
      status: i.status,
      dataMode: i.dataMode,
      startedAtUtc: new Date(i.startedAtUtc),
      endedAtUtc: i.endedAtUtc ? new Date(i.endedAtUtc) : null,
      expiresAtUtc: i.expiresAtUtc ? new Date(i.expiresAtUtc) : null,
    })),
    rides: rideDocs.map(mapRideDoc),
    participants: participantDocs.map(mapParticipantDoc),
    requests: reqDocs.map(mapRequestDoc),
    offers: offerDocs.map(mapOfferDoc),
    intents: [],
    recommendations: recDocs.map(mapRecDoc),
    commitments: commDocs.map(mapCommDoc),
    commuteOccurrences: [],
    disruptions: [],
    disruptionAssessments: [],
    disruptionDeliveries: [],
    forecastPairs: [],
    sourceWatermarkUtc: new Date(watermarkMs),
  };
}

export async function loadOperatorDataset(params: {
  operatorId: mongoose.Types.ObjectId;
  dataMode: AnalyticsDataMode;
  windowStartUtc: Date;
  windowEndUtc: Date;
  stationCode?: string;
}): Promise<{
  dataset: LoadedAnalyticsDataset;
  attributedDriverProfileIds: string[];
}> {
  // Attribute strictly to records bearing explicit operatorId at transaction time,
  // or currently active affiliated fleet drivers with valid verified profiles.
  const [memberships, affiliatedDrivers] = await Promise.all([
    OperatorMembershipModel.find({
      operatorId: params.operatorId,
      status: "active",
    })
      .select("userId")
      .lean(),
    DriverProfileModel.find({
      operatorId: params.operatorId,
      verificationStatus: "approved",
    })
      .select("_id userId")
      .lean(),
  ]);

  const driverIdSet = new Set<string>(affiliatedDrivers.map((d) => String(d._id)));
  const memberUserIds = memberships.map((m) => m.userId);
  if (memberUserIds.length > 0) {
    const memberProfiles = await DriverProfileModel.find({
      userId: { $in: memberUserIds },
      operatorId: params.operatorId,
      verificationStatus: "approved",
    })
      .select("_id")
      .lean();
    for (const p of memberProfiles) driverIdSet.add(String(p._id));
  }

  const driverObjIds = Array.from(driverIdSet).map(
    (id) => new mongoose.Types.ObjectId(id)
  );

  // Strict historical ownership: intervals & rides MUST match operatorId explicitly,
  // preventing attributing prior independent rides to a newly joined operator.
  const rideFilter: Record<string, unknown> = {
    operatorId: params.operatorId,
    dataMode: params.dataMode,
    assignedAtUtc: { $lt: params.windowEndUtc },
    $or: [
      { completedAtUtc: { $gte: params.windowStartUtc } },
      { cancelledAtUtc: { $gte: params.windowStartUtc } },
      { interruptedAtUtc: { $gte: params.windowStartUtc } },
      { assignedAtUtc: { $gte: params.windowStartUtc } },
    ],
  };
  if (params.stationCode) rideFilter.pickupStationCode = params.stationCode;

  const [intervalDocs, rideDocs, offerDocs, recDocs, commDocs, commuteDocs, disruptionDocs] =
    await Promise.all([
      DriverAvailabilityIntervalModel.find({
        operatorId: params.operatorId,
        dataMode: params.dataMode,
        startedAtUtc: { $lt: params.windowEndUtc },
        $or: [
          { endedAtUtc: null },
          { endedAtUtc: { $gte: params.windowStartUtc } },
        ],
      })
        .limit(8000)
        .lean(),
      RideModel.find(rideFilter).limit(5000).lean(),
      driverObjIds.length > 0
        ? DriverOfferModel.find({
            driverProfileId: { $in: driverObjIds },
            dataMode: params.dataMode,
            createdAt: { $gte: params.windowStartUtc, $lt: params.windowEndUtc },
          })
            .limit(5000)
            .lean()
        : Promise.resolve([]),
      driverObjIds.length > 0
        ? PositioningRecommendationModel.find({
            driverProfileId: { $in: driverObjIds },
            dataMode: params.dataMode,
            originUtc: { $gte: params.windowStartUtc, $lt: params.windowEndUtc },
          })
            .limit(5000)
            .lean()
        : Promise.resolve([]),
      driverObjIds.length > 0
        ? PositioningCommitmentModel.find({
            driverProfileId: { $in: driverObjIds },
            dataMode: params.dataMode,
            acceptedAtUtc: { $gte: params.windowStartUtc, $lt: params.windowEndUtc },
            ...(params.stationCode ? { stationCode: params.stationCode } : {}),
          })
            .limit(5000)
            .lean()
        : Promise.resolve([]),
      CommuteOccurrenceModel.find({
        dataMode: params.dataMode,
        windowStartUtc: {
          $gte: params.windowStartUtc,
          $lt: params.windowEndUtc,
        },
        ...(params.stationCode ? { stationCode: params.stationCode } : {}),
      })
        .limit(5000)
        .lean(),
      ServiceDisruptionModel.find({
        dataMode: params.dataMode,
        lifecycleState: { $in: ["published", "resolved", "expired"] },
        effectiveStartUtc: { $lt: params.windowEndUtc },
        $or: [
          { effectiveEndUtc: null },
          { effectiveEndUtc: { $gte: params.windowStartUtc } },
        ],
        ...(params.stationCode ? { affectedStationCodes: params.stationCode } : {}),
      })
        .limit(1000)
        .lean(),
    ]);

  const rideIds = rideDocs.map((r) => r._id);
  const reqIds = rideDocs.map((r) => r.rideRequestId);
  const [participantDocs, reqDocs] =
    rideIds.length > 0
      ? await Promise.all([
          RideParticipantModel.find({
            rideId: { $in: rideIds },
            dataMode: params.dataMode,
          }).lean(),
          RideRequestModel.find({
            _id: { $in: reqIds },
            dataMode: params.dataMode,
          }).lean(),
        ])
      : [[], []];

  return {
    attributedDriverProfileIds: Array.from(driverIdSet),
    dataset: {
      segments: intervalDocs.map((i) => ({
        id: String(i._id),
        driverProfileId: String(i.driverProfileId),
        operatorId: i.operatorId ? String(i.operatorId) : null,
        status: i.status,
        dataMode: i.dataMode,
        startedAtUtc: new Date(i.startedAtUtc),
        endedAtUtc: i.endedAtUtc ? new Date(i.endedAtUtc) : null,
        expiresAtUtc: i.expiresAtUtc ? new Date(i.expiresAtUtc) : null,
      })),
      rides: rideDocs.map(mapRideDoc),
      participants: participantDocs.map(mapParticipantDoc),
      requests: reqDocs.map(mapRequestDoc),
      offers: offerDocs.map(mapOfferDoc),
      intents: [],
      recommendations: recDocs.map(mapRecDoc),
      commitments: commDocs.map(mapCommDoc),
      commuteOccurrences: commuteDocs.map(mapCommuteDoc),
      disruptions: disruptionDocs.map(mapDisruptionDoc),
      disruptionAssessments: [],
      disruptionDeliveries: [],
      forecastPairs: [],
      sourceWatermarkUtc: new Date(),
    },
  };
}

export async function loadSystemDataset(params: {
  dataMode: AnalyticsDataMode;
  windowStartUtc: Date;
  windowEndUtc: Date;
  stationCode?: string;
  horizonMinutes?: 5 | 15 | 30;
}): Promise<LoadedAnalyticsDataset> {
  const obsDataModes: readonly import("../../types/provenance.js").DataMode[] =
    params.dataMode === "SIMULATED" ? ["SIMULATED"] : ["LIVE", "HISTORICAL"];
  const fcstDataModes: readonly import("../../types/provenance.js").DataMode[] =
    params.dataMode === "SIMULATED" ? ["SIMULATED"] : ["LIVE", "ESTIMATED", "HISTORICAL"];

  const [
    intervalDocs,
    reqDocs,
    rideDocs,
    participantDocs,
    offerDocs,
    intentDocs,
    recDocs,
    commDocs,
    commuteDocs,
    disruptionDocs,
    assessDocs,
    deliveryDocs,
    obsDocs,
    fcstDocs,
  ] = await Promise.all([
    DriverAvailabilityIntervalModel.find({
      dataMode: params.dataMode,
      startedAtUtc: { $lt: params.windowEndUtc },
      $or: [
        { endedAtUtc: null },
        { endedAtUtc: { $gte: params.windowStartUtc } },
      ],
    })
      .limit(10000)
      .lean(),
    RideRequestModel.find({
      dataMode: params.dataMode,
      createdAt: { $gte: params.windowStartUtc, $lt: params.windowEndUtc },
      ...(params.stationCode ? { pickupStationCode: params.stationCode } : {}),
    })
      .limit(8000)
      .lean(),
    RideModel.find({
      dataMode: params.dataMode,
      assignedAtUtc: { $lt: params.windowEndUtc },
      $or: [
        { completedAtUtc: { $gte: params.windowStartUtc } },
        { cancelledAtUtc: { $gte: params.windowStartUtc } },
        { interruptedAtUtc: { $gte: params.windowStartUtc } },
        { assignedAtUtc: { $gte: params.windowStartUtc } },
      ],
      ...(params.stationCode ? { pickupStationCode: params.stationCode } : {}),
    })
      .limit(8000)
      .lean(),
    RideParticipantModel.find({
      dataMode: params.dataMode,
      confirmedAtUtc: { $gte: params.windowStartUtc, $lt: params.windowEndUtc },
    })
      .limit(10000)
      .lean(),
    DriverOfferModel.find({
      dataMode: params.dataMode,
      createdAt: { $gte: params.windowStartUtc, $lt: params.windowEndUtc },
    })
      .limit(10000)
      .lean(),
    PoolingIntentModel.find({
      dataMode: params.dataMode,
      createdAt: { $gte: params.windowStartUtc, $lt: params.windowEndUtc },
      ...(params.stationCode ? { pickupStationCode: params.stationCode } : {}),
    })
      .limit(8000)
      .lean(),
    PositioningRecommendationModel.find({
      dataMode: params.dataMode,
      originUtc: { $gte: params.windowStartUtc, $lt: params.windowEndUtc },
    })
      .limit(8000)
      .lean(),
    PositioningCommitmentModel.find({
      dataMode: params.dataMode,
      acceptedAtUtc: { $gte: params.windowStartUtc, $lt: params.windowEndUtc },
      ...(params.stationCode ? { stationCode: params.stationCode } : {}),
    })
      .limit(8000)
      .lean(),
    CommuteOccurrenceModel.find({
      dataMode: params.dataMode,
      windowStartUtc: {
        $gte: params.windowStartUtc,
        $lt: params.windowEndUtc,
      },
      ...(params.stationCode ? { stationCode: params.stationCode } : {}),
    })
      .limit(8000)
      .lean(),
    ServiceDisruptionModel.find({
      dataMode: params.dataMode,
      lifecycleState: { $in: ["published", "resolved", "expired"] },
      effectiveStartUtc: { $lt: params.windowEndUtc },
      $or: [
        { effectiveEndUtc: null },
        { effectiveEndUtc: { $gte: params.windowStartUtc } },
      ],
      ...(params.stationCode ? { affectedStationCodes: params.stationCode } : {}),
    })
      .limit(2000)
      .lean(),
    DisruptionAssessmentModel.find({
      dataMode: params.dataMode,
      evaluatedAtUtc: { $gte: params.windowStartUtc, $lt: params.windowEndUtc },
    })
      .limit(5000)
      .lean(),
    DisruptionDeliveryModel.find({
      dataMode: params.dataMode,
      createdAt: { $gte: params.windowStartUtc, $lt: params.windowEndUtc },
    })
      .limit(5000)
      .lean(),
    StationDemandObservationModel.find({
      dataMode: { $in: obsDataModes },
      actualRideRequestsCount: { $ne: null },
      windowStartUtc: { $gte: params.windowStartUtc, $lt: params.windowEndUtc },
      ...(params.stationCode ? { stationCode: params.stationCode } : {}),
      ...(params.horizonMinutes ? { bucketMinutes: params.horizonMinutes } : {}),
    })
      .limit(5000)
      .lean(),
    DemandForecastModel.find({
      dataMode: { $in: fcstDataModes },
      originUtc: { $gte: params.windowStartUtc, $lt: params.windowEndUtc },
      ...(params.stationCode ? { stationCode: params.stationCode } : {}),
      ...(params.horizonMinutes ? { horizonMinutes: params.horizonMinutes } : {}),
    })
      .limit(5000)
      .lean(),
  ]);

  const obsMap = new Map<string, number>();
  for (const obs of obsDocs) {
    if (obs.actualRideRequestsCount === null || obs.actualRideRequestsCount === undefined) {
      continue;
    }
    const key = `${obs.stationCode}|${obs.bucketMinutes}|${new Date(obs.windowStartUtc).toISOString()}`;
    obsMap.set(key, obs.actualRideRequestsCount);
  }

  const forecastPairs: ForecastEvalPairInput[] = [];
  for (const fc of fcstDocs) {
    const key = `${fc.stationCode}|${fc.horizonMinutes}|${new Date(fc.originUtc).toISOString()}`;
    const actual = obsMap.get(key) ?? null;
    if (actual === null) continue;
    forecastPairs.push({
      stationCode: fc.stationCode,
      horizonMinutes: fc.horizonMinutes,
      dataMode: params.dataMode,
      originUtc: new Date(fc.originUtc),
      targetWindowEndUtc: new Date(fc.targetWindowEndUtc),
      forecastComputedAtUtc: new Date(fc.computedAtUtc),
      expectedRequests: fc.expectedRequests,
      lowerBound: fc.lowerBound,
      upperBound: fc.upperBound,
      intervalAvailable: fc.intervalAvailable,
      actualRideRequestsCount: actual,
    });
  }

  return {
    segments: intervalDocs.map((i) => ({
      id: String(i._id),
      driverProfileId: String(i.driverProfileId),
      operatorId: i.operatorId ? String(i.operatorId) : null,
      status: i.status,
      dataMode: i.dataMode,
      startedAtUtc: new Date(i.startedAtUtc),
      endedAtUtc: i.endedAtUtc ? new Date(i.endedAtUtc) : null,
      expiresAtUtc: i.expiresAtUtc ? new Date(i.expiresAtUtc) : null,
    })),
    rides: rideDocs.map(mapRideDoc),
    participants: participantDocs.map(mapParticipantDoc),
    requests: reqDocs.map(mapRequestDoc),
    offers: offerDocs.map(mapOfferDoc),
    intents: intentDocs.map((i) => ({
      id: String(i._id),
      dataMode: i.dataMode,
      state: i.state,
      createdAtUtc: new Date(i.createdAt),
    })),
    recommendations: recDocs.map(mapRecDoc),
    commitments: commDocs.map(mapCommDoc),
    commuteOccurrences: commuteDocs.map(mapCommuteDoc),
    disruptions: disruptionDocs.map(mapDisruptionDoc),
    disruptionAssessments: assessDocs.map((a) => ({
      id: String(a._id),
      dataMode: a.dataMode,
      status: a.status,
      evaluatedAtUtc: new Date(a.evaluatedAtUtc),
    })),
    disruptionDeliveries: deliveryDocs.map((d) => ({
      eventKey: d.eventKey,
      dataMode: d.dataMode,
      status: d.status,
    })),
    forecastPairs,
    sourceWatermarkUtc: new Date(),
  };
}

function mapRideDoc(r: {
  _id: unknown;
  rideRequestId: unknown;
  driverProfileId: unknown;
  operatorId?: unknown | null;
  dataMode: AnalyticsDataMode;
  rideType: "solo" | "pooled";
  pickupStationCode: string;
  status: RideRecordInput["status"];
  requiredSeats: number;
  vehicleSeatingCapacity: number;
  totalEstimatedFarePaise: number;
  farePolicyVersionTag: string;
  assignedAtUtc: Date;
  arrivedAtUtc?: Date | null;
  startedAtUtc?: Date | null;
  completedAtUtc?: Date | null;
  cancelledAtUtc?: Date | null;
  interruptedAtUtc?: Date | null;
  terminalReasonCode?: string | null;
}): RideRecordInput {
  return {
    id: String(r._id),
    rideRequestId: String(r.rideRequestId),
    driverProfileId: String(r.driverProfileId),
    operatorId: r.operatorId ? String(r.operatorId) : null,
    dataMode: r.dataMode,
    rideType: r.rideType,
    pickupStationCode: r.pickupStationCode,
    status: r.status,
    requiredSeats: r.requiredSeats,
    vehicleSeatingCapacity: r.vehicleSeatingCapacity,
    totalEstimatedFarePaise: r.totalEstimatedFarePaise ?? null,
    farePolicyVersionTag: r.farePolicyVersionTag,
    assignedAtUtc: new Date(r.assignedAtUtc),
    arrivedAtUtc: r.arrivedAtUtc ? new Date(r.arrivedAtUtc) : null,
    startedAtUtc: r.startedAtUtc ? new Date(r.startedAtUtc) : null,
    completedAtUtc: r.completedAtUtc ? new Date(r.completedAtUtc) : null,
    cancelledAtUtc: r.cancelledAtUtc ? new Date(r.cancelledAtUtc) : null,
    interruptedAtUtc: r.interruptedAtUtc ? new Date(r.interruptedAtUtc) : null,
    terminalReasonCode: r.terminalReasonCode ?? null,
  };
}

function mapParticipantDoc(p: {
  _id: unknown;
  rideId: unknown;
  rideRequestId: unknown;
  passengerUserId: unknown;
  dataMode: AnalyticsDataMode;
  partySize: number;
  estimatedFarePaise: number;
  soloComparablePaise?: number | null;
  status: RideParticipantInput["status"];
  confirmedAtUtc: Date;
  boardedAtUtc?: Date | null;
  droppedOffAtUtc?: Date | null;
}): RideParticipantInput {
  return {
    id: String(p._id),
    rideId: String(p.rideId),
    rideRequestId: String(p.rideRequestId),
    passengerUserId: String(p.passengerUserId),
    dataMode: p.dataMode,
    partySize: p.partySize,
    estimatedFarePaise: p.estimatedFarePaise,
    soloComparablePaise: p.soloComparablePaise ?? null,
    status: p.status,
    confirmedAtUtc: new Date(p.confirmedAtUtc),
    boardedAtUtc: p.boardedAtUtc ? new Date(p.boardedAtUtc) : null,
    droppedOffAtUtc: p.droppedOffAtUtc ? new Date(p.droppedOffAtUtc) : null,
  };
}

function mapRequestDoc(req: {
  _id: unknown;
  dataMode: AnalyticsDataMode;
  pickupStationCode: string;
  requiredSeats: number;
  status: RideRequestInput["status"];
  createdAt: Date;
  updatedAt: Date;
}): RideRequestInput {
  return {
    id: String(req._id),
    dataMode: req.dataMode,
    pickupStationCode: req.pickupStationCode,
    requiredSeats: req.requiredSeats,
    status: req.status,
    createdAtUtc: new Date(req.createdAt),
    updatedAtUtc: new Date(req.updatedAt),
  };
}

function mapOfferDoc(o: {
  _id: unknown;
  driverProfileId: unknown;
  dataMode: AnalyticsDataMode;
  status: DriverOfferInput["status"];
  createdAt: Date;
}): DriverOfferInput {
  return {
    id: String(o._id),
    driverProfileId: String(o.driverProfileId),
    dataMode: o.dataMode,
    status: o.status,
    createdAtUtc: new Date(o.createdAt),
  };
}

function mapRecDoc(r: {
  _id: unknown;
  driverProfileId: unknown;
  dataMode: AnalyticsDataMode;
  status: PositioningRecInput["status"];
  stayPutRecommended: boolean;
  candidates: Array<{ stationCode: string; straightLineDistanceMeters: number }>;
  selectedStationCode?: string | null;
  originUtc: Date;
}): PositioningRecInput {
  return {
    id: String(r._id),
    driverProfileId: String(r.driverProfileId),
    dataMode: r.dataMode,
    status: r.status,
    stayPutRecommended: r.stayPutRecommended,
    candidates: (r.candidates ?? []).map((c) => ({
      stationCode: c.stationCode,
      straightLineDistanceMeters: c.straightLineDistanceMeters,
    })),
    selectedStationCode: r.selectedStationCode ?? null,
    originUtc: new Date(r.originUtc),
  };
}

function mapCommDoc(c: {
  _id: unknown;
  driverProfileId: unknown;
  stationCode: string;
  dataMode: AnalyticsDataMode;
  status: PositioningCommitmentInput["status"];
  acceptedAtUtc: Date;
}): PositioningCommitmentInput {
  return {
    id: String(c._id),
    driverProfileId: String(c.driverProfileId),
    stationCode: c.stationCode,
    dataMode: c.dataMode,
    status: c.status,
    acceptedAtUtc: new Date(c.acceptedAtUtc),
  };
}

function mapCommuteDoc(o: {
  _id: unknown;
  occurrenceKey: string;
  dataMode: AnalyticsDataMode;
  direction: CommuteOccurrenceInput["direction"];
  dispatchSupported: boolean;
  status: CommuteOccurrenceInput["status"];
  windowEndUtc: Date;
}): CommuteOccurrenceInput {
  return {
    id: String(o._id),
    occurrenceKey: o.occurrenceKey,
    dataMode: o.dataMode,
    direction: o.direction,
    dispatchSupported: o.dispatchSupported,
    status: o.status,
    windowEndUtc: new Date(o.windowEndUtc),
  };
}

function mapDisruptionDoc(d: {
  disruptionCode: string;
  dataMode: AnalyticsDataMode;
  lifecycleState: string;
  affectedStationCodes: string[];
  effectiveStartUtc: Date;
  effectiveEndUtc?: Date | null;
}): DisruptionInput {
  return {
    disruptionCode: d.disruptionCode,
    dataMode: d.dataMode,
    lifecycleState: d.lifecycleState,
    affectedStationCodes: d.affectedStationCodes ?? [],
    effectiveStartUtc: new Date(d.effectiveStartUtc),
    effectiveEndUtc: d.effectiveEndUtc ? new Date(d.effectiveEndUtc) : null,
  };
}
