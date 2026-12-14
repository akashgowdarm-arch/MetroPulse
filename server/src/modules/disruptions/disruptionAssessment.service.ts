import crypto from "node:crypto";
import mongoose from "mongoose";
import { AppError } from "../../middleware/errorHandler.js";
import {
  DisruptionAssessmentModel,
  type DisruptionContextType,
  type DisruptionImpactStatus,
  type IDisruptionAssessment,
} from "../../models/DisruptionAssessment.model.js";
import { DisruptionSourceModel } from "../../models/DisruptionSource.model.js";
import { type IServiceDisruption } from "../../models/ServiceDisruption.model.js";
import {
  evaluateCorridorReachability,
  loadOrderedCorridorNodes,
} from "./corridorGraph.service.js";
import { getPublishedEffectiveDisruptions } from "./disruptionIngestion.service.js";
import { ensureDefaultDisruptionSources } from "./disruptionPolicy.service.js";

export function computeActiveDisruptionDigest(docs: IServiceDisruption[]): string {
  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify(
        docs
          .map((d) => ({
            id: String(d._id),
            code: d.disruptionCode,
            v: d.version,
            end: d.effectiveEndUtc ? d.effectiveEndUtc.toISOString() : null,
          }))
          .sort((a, b) => a.code.localeCompare(b.code))
      )
    )
    .digest("hex")
    .slice(0, 32);
}

export async function assessDisruptionImpact(params: {
  dataMode: "SIMULATED" | "REAL";
  contextType: DisruptionContextType;
  contextEntityId?: string | mongoose.Types.ObjectId | null;
  passengerUserId?: string | mongoose.Types.ObjectId | null;
  corridorId?: string;
  stationCode?: string | null;
  pickupZoneCode?: string | null;
  direction?:
    | "eastbound_whitefield"
    | "westbound_challaghatta"
    | "station_to_destination"
    | "destination_to_station"
    | null;
  atUtc?: Date;
  windowEndUtc?: Date;
  persist?: boolean;
}): Promise<{
  assessment: Omit<IDisruptionAssessment, keyof mongoose.Document> & { _id?: mongoose.Types.ObjectId };
  matchingDisruptions: IServiceDisruption[];
  digest: string;
}> {
  const nowUtc = new Date();
  const atUtc = params.atUtc ?? nowUtc;
  const corridorId = params.corridorId ?? "purple-indiranagar-whitefield";
  await ensureDefaultDisruptionSources();

  const [published, nodes, authSource] = await Promise.all([
    getPublishedEffectiveDisruptions({
      dataMode: params.dataMode,
      corridorId,
      atUtc,
      windowEndUtc: params.windowEndUtc ?? atUtc,
    }),
    loadOrderedCorridorNodes(corridorId),
    DisruptionSourceModel.findOne({ sourceKey: "bmrcl_authorized_feed" }).lean(),
  ]);

  const digest = computeActiveDisruptionDigest(published);
  const stationCode = params.stationCode ? params.stationCode.trim().toUpperCase() : null;
  const zoneCode = params.pickupZoneCode ? params.pickupZoneCode.trim().toUpperCase() : null;

  const matching: IServiceDisruption[] = [];
  const closedStations = new Set<string>();
  const restrictedZones = new Set<string>();
  const uncertaintyReasons: string[] = [];

  for (const d of published) {
    if (d.incidentType === "station_closed") {
      d.affectedStationCodes.forEach((s) => closedStations.add(s.toUpperCase()));
    }
    d.restrictedPickupZoneCodes.forEach((z) => restrictedZones.add(z.toUpperCase()));

    const hitsStation = stationCode && d.affectedStationCodes.includes(stationCode);
    const hitsZone = zoneCode && d.restrictedPickupZoneCodes.includes(zoneCode);
    const hitsSegment =
      stationCode &&
      d.affectedSegments.some(
        (seg) =>
          seg.fromStationCode === stationCode || seg.toStationCode === stationCode
      );
    const isCorridorWide =
      params.contextType === "corridor" || d.affectedStationCodes.length >= 4;

    if (hitsStation || hitsZone || hitsSegment || (params.contextType === "corridor" && d.active)) {
      matching.push(d);
    } else if (isCorridorWide && d.incidentType !== "service_resumed") {
      uncertaintyReasons.push(
        `Corridor disruption ${d.disruptionCode} (${d.incidentType}) may indirectly affect arrivals.`
      );
      matching.push(d);
    }
  }

  let status: DisruptionImpactStatus = "unaffected_within_known_scope";
  let explanation =
    params.dataMode === "SIMULATED"
      ? "No published simulated disruption directly impacts the requested corridor station or pickup zone."
      : "No reviewed informational notice affects the specified station, though live official telemetry is unavailable.";

  if (
    params.dataMode === "REAL" &&
    published.length === 0 &&
    (!authSource?.pollingEnabled || authSource.lastPollOutcome !== "ok")
  ) {
    status = "unknown";
    explanation =
      "Real-time BMRCL alert feed is unavailable/disabled; real service status is UNKNOWN rather than confirmed normal.";
    uncertaintyReasons.push("Authorized live transit feed is disconnected or disabled.");
  } else if (matching.length > 0) {
    const directCritical = matching.some(
      (d) =>
        (stationCode &&
          d.affectedStationCodes.includes(stationCode) &&
          ["station_closed", "segment_closed", "partial_suspension"].includes(d.incidentType)) ||
        (zoneCode && d.restrictedPickupZoneCodes.includes(zoneCode))
    );
    const hasUnknownType = matching.some((d) => d.incidentType === "unknown");
    if (directCritical) {
      status = "affected";
      explanation = `${matching.map((m) => `${m.disruptionCode} (${m.incidentType})`).join("; ")} directly affects ${zoneCode ?? stationCode ?? corridorId}.`;
    } else if (hasUnknownType) {
      status = "unknown";
      explanation = `Incident classification is unknown (${matching.map((m) => m.disruptionCode).join(", ")}); exercise caution pending admin review.`;
    } else {
      status = "possibly_affected";
      explanation = `${matching.map((m) => `${m.disruptionCode} (${m.incidentType})`).join("; ")} overlaps this corridor window.`;
    }
  }

  if (stationCode) {
    const reach = evaluateCorridorReachability({
      nodes,
      originStationCode: stationCode,
      closedStationCodes: closedStations,
      closedSegments: published.flatMap((d) =>
        d.incidentType === "segment_closed" || d.incidentType === "partial_suspension"
          ? d.affectedSegments
          : []
      ),
    });
    if (reach.westwardContinuationUncertain && params.dataMode === "REAL") {
      uncertaintyReasons.push(
        "Purple Line continues west of Indiranagar toward Challaghatta outside this corridor feed."
      );
    }
    if (params.direction === "destination_to_station") {
      uncertaintyReasons.push(
        "Reverse leg (destination -> station) remains planning-only until reverse dispatch contracts are enabled."
      );
    }
  }

  const assessmentCode = `AST-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
  const docPayload = {
    assessmentCode,
    dataMode: params.dataMode,
    isSimulated: params.dataMode === "SIMULATED",
    passengerUserId: params.passengerUserId
      ? new mongoose.Types.ObjectId(String(params.passengerUserId))
      : null,
    contextType: params.contextType,
    contextEntityId: params.contextEntityId
      ? new mongoose.Types.ObjectId(String(params.contextEntityId))
      : null,
    corridorId,
    originStationCode: stationCode,
    originZoneCode: zoneCode,
    direction: params.direction ?? null,
    status,
    explanation: explanation.slice(0, 495),
    uncertaintyReasons,
    disruptionIds: matching.map((m) => m._id),
    disruptionCodes: matching.map((m) => m.disruptionCode),
    disruptionRevisionDigest: digest,
    affectedStationCodes: Array.from(
      new Set(matching.flatMap((m) => m.affectedStationCodes))
    ),
    affectedZoneCodes: Array.from(restrictedZones),
    evaluatedAtUtc: nowUtc,
    expiresAtUtc: new Date(nowUtc.getTime() + 15 * 60_000),
  };

  if (params.persist === false) {
    return {
      assessment: docPayload as unknown as IDisruptionAssessment,
      matchingDisruptions: matching,
      digest,
    };
  }

  const saved = await DisruptionAssessmentModel.create(docPayload);
  return {
    assessment: saved,
    matchingDisruptions: matching,
    digest,
  };
}

export async function getAssessmentByIdForActor(
  assessmentIdOrCode: string,
  actorUserId?: string,
  actorRole?: string
) {
  const query = mongoose.Types.ObjectId.isValid(assessmentIdOrCode)
    ? { _id: assessmentIdOrCode }
    : { assessmentCode: assessmentIdOrCode.trim().toUpperCase() };
  const doc = await DisruptionAssessmentModel.findOne(query).lean();
  if (!doc) {
    throw new AppError("Disruption assessment not found.", 404, "ASSESSMENT_NOT_FOUND");
  }
  if (
    doc.passengerUserId &&
    actorRole !== "admin" &&
    String(doc.passengerUserId) !== String(actorUserId ?? "")
  ) {
    throw new AppError("Forbidden assessment access.", 403, "FORBIDDEN_ASSESSMENT");
  }
  return doc;
}
