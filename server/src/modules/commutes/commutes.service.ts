import crypto from "node:crypto";
import mongoose from "mongoose";
import { AppError } from "../../middleware/errorHandler.js";
import { CommuteExceptionModel } from "../../models/CommuteException.model.js";
import {
  CommuteOccurrenceModel,
  type ICommuteOccurrence,
} from "../../models/CommuteOccurrence.model.js";
import {
  ScheduledCommuteModel,
  type CommuteDirection,
  type CommuteLegLabel,
  type CommuteRidePreference,
  type IScheduledCommute,
} from "../../models/ScheduledCommute.model.js";
import type { VehicleCategory } from "../../models/Vehicle.model.js";
import { recordAuditLog } from "../../services/audit.service.js";
import {
  isWithinBengaluruBounds,
  validateCoordinates,
} from "../../services/geospatial.service.js";
import { getIstDateContext } from "../../services/metroProviders.js";
import {
  evaluateRealCommuteGate,
  getOrCreateActiveCommutePolicy,
  isDirectionDispatchSupported,
  validateActiveStationAndZoneForCommute,
} from "./commutePolicy.service.js";
import {
  addDaysLocalDate,
  assertValidIanaTimezone,
  diffDaysLocalDate,
  expandEligibleLocalDates,
  parseLocalTimeHHMM,
  parseStrictLocalDate,
  zonedWallClockToUtc,
} from "./commuteTime.js";
import {
  checkCommuteIdempotency,
  emitCommuteScopedUpdate,
  saveCommuteIdempotency,
} from "./commuteSync.service.js";

export function sanitizeOccurrenceForPassenger(occ: ICommuteOccurrence | Record<string, unknown>) {
  const rec = occ as Record<string, unknown>;
  return {
    id: String(rec._id),
    occurrenceCode: rec.occurrenceCode,
    scheduledCommuteId: String(rec.scheduledCommuteId),
    templateVersionGenerated: rec.templateVersionGenerated,
    legLabel: rec.legLabel,
    direction: rec.direction,
    dispatchSupported: Boolean(rec.dispatchSupported),
    dataMode: rec.dataMode,
    isSimulated: rec.dataMode !== "REAL",
    timezone: rec.timezone,
    localDate: rec.localDate,
    serviceDateIst: rec.serviceDateIst,
    localTimeHHMM: rec.localTimeHHMM,
    desiredDepartureUtc: rec.desiredDepartureUtc,
    windowStartUtc: rec.windowStartUtc,
    windowEndUtc: rec.windowEndUtc,
    matchWindowOpensUtc: rec.matchWindowOpensUtc,
    dispatchWindowOpensUtc: rec.dispatchWindowOpensUtc,
    expiresAtUtc: rec.expiresAtUtc,
    stationCode: rec.stationCode,
    pickupZoneCode: rec.pickupZoneCode,
    destinationDisplayArea: rec.destinationDisplayArea,
    partySize: rec.partySize,
    ridePreference: rec.ridePreference,
    maxExtraDetourMinutes: rec.maxExtraDetourMinutes,
    maxExtraDetourMeters: rec.maxExtraDetourMeters,
    maxEstimatedFarePaise: rec.maxEstimatedFarePaise ?? null,
    preferredVehicleCategory: rec.preferredVehicleCategory ?? null,
    accessibilityRequired: Boolean(rec.accessibilityRequired),
    remindersEnabled: Boolean(rec.remindersEnabled),
    reminderSentAtUtc: rec.reminderSentAtUtc ?? null,
    hasDateOverride: Boolean(rec.hasDateOverride),
    reviewSnapshot: rec.reviewSnapshot ?? null,
    perOccurrenceConsentGranted: Boolean(rec.perOccurrenceConsentGranted),
    consentedAtUtc: rec.consentedAtUtc ?? null,
    consentedOption: rec.consentedOption ?? null,
    poolingIntentId: rec.poolingIntentId ? String(rec.poolingIntentId) : null,
    poolingProposalId: rec.poolingProposalId ? String(rec.poolingProposalId) : null,
    poolingQuoteVersion: rec.poolingQuoteVersion ?? null,
    rideRequestId: rec.rideRequestId ? String(rec.rideRequestId) : null,
    rideId: rec.rideId ? String(rec.rideId) : null,
    status: rec.status,
    active: Boolean(rec.active),
    version: rec.version,
    closedReason: rec.closedReason ?? null,
    lastErrorCode: rec.lastErrorCode ?? null,
    disclaimer:
      rec.direction === "destination_to_station" && !rec.dispatchSupported
        ? "Planning-only feeder schedule: reverse station drop-off dispatch is not yet supported by upstream pickup zones."
        : "SIMULATED recurring schedule occurrence only — not a booked ride or guaranteed vehicle.",
  };
}

export function sanitizeTemplateForPassenger(tpl: IScheduledCommute | Record<string, unknown>) {
  const rec = tpl as Record<string, unknown>;
  return {
    id: String(rec._id),
    commuteCode: rec.commuteCode,
    nickname: rec.nickname,
    legLabel: rec.legLabel,
    direction: rec.direction,
    dispatchSupported: Boolean(rec.dispatchSupported),
    dataMode: rec.dataMode,
    isSimulated: rec.dataMode !== "REAL",
    status: rec.status,
    templateVersion: rec.templateVersion,
    timezone: rec.timezone,
    weekdays: rec.weekdays,
    localTimeHHMM: rec.localTimeHHMM,
    startDateLocal: rec.startDateLocal,
    endDateLocal: rec.endDateLocal,
    departureFlexMinutes: rec.departureFlexMinutes,
    stationCode: rec.stationCode,
    pickupZoneCode: rec.pickupZoneCode,
    destinationDisplayArea: rec.destinationDisplayArea,
    partySize: rec.partySize,
    ridePreference: rec.ridePreference,
    maxExtraDetourMinutes: rec.maxExtraDetourMinutes,
    maxExtraDetourMeters: rec.maxExtraDetourMeters,
    maxEstimatedFarePaise: rec.maxEstimatedFarePaise ?? null,
    preferredVehicleCategory: rec.preferredVehicleCategory ?? null,
    accessibilityRequired: Boolean(rec.accessibilityRequired),
    remindersEnabled: Boolean(rec.remindersEnabled),
    reminderLeadMinutes: rec.reminderLeadMinutes,
    pauseUntilDateLocal: rec.pauseUntilDateLocal ?? null,
    institutionLabel: rec.institutionLabel ?? null,
    policyVersionTag: rec.policyVersionTag,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
    disclaimer:
      "Recurring commute template stores planning preferences only — every trip requires per-occurrence quote review and explicit consent.",
  };
}

export async function previewScheduleOccurrences(params: {
  startDateLocal: string;
  endDateLocal: string;
  weekdays: number[];
  localTimeHHMM: string;
  timezone?: string;
  nowUtc?: Date;
}) {
  const policy = await getOrCreateActiveCommutePolicy("SIMULATED");
  const tz = assertValidIanaTimezone(params.timezone ?? "Asia/Kolkata");
  if (!policy.supportedTimezones.includes(tz)) {
    throw new AppError(
      `Timezone '${tz}' is not supported by the active commute policy.`,
      400,
      "UNSUPPORTED_TIMEZONE"
    );
  }
  parseLocalTimeHHMM(params.localTimeHHMM);
  const span = diffDaysLocalDate(params.startDateLocal, params.endDateLocal);
  if (span < 0 || span > policy.maxTemplateValidityDays) {
    throw new AppError(
      `Schedule validity window must be between 1 and ${policy.maxTemplateValidityDays} days.`,
      400,
      "INVALID_VALIDITY_SPAN"
    );
  }

  const nowUtc = params.nowUtc ?? new Date();
  const todayIst = getIstDateContext(nowUtc).calendarDateIst;
  const horizonEndLocal = addDaysLocalDate(todayIst, policy.defaultHorizonDays - 1);
  const dates = expandEligibleLocalDates({
    startDateLocal:
      diffDaysLocalDate(todayIst, params.startDateLocal) < 0 ? todayIst : params.startDateLocal,
    endDateLocal: params.endDateLocal,
    weekdays: params.weekdays,
    horizonEndLocal,
  });

  return {
    timezone: tz,
    horizonDays: policy.defaultHorizonDays,
    previewDates: dates.map((d) => {
      const converted = zonedWallClockToUtc(d, params.localTimeHHMM, tz);
      return {
        localDate: d,
        serviceDateIst: converted.serviceDateIst,
        desiredDepartureUtc: converted.utcDate.toISOString(),
      };
    }),
  };
}

export async function materializeOccurrencesForTemplate(params: {
  template: IScheduledCommute;
  nowUtc?: Date;
  horizonDaysOverride?: number;
}): Promise<{ createdCount: number; updatedCount: number }> {
  const { template } = params;
  if (template.status !== "active") return { createdCount: 0, updatedCount: 0 };

  const policy = await getOrCreateActiveCommutePolicy(template.dataMode);
  const nowUtc = params.nowUtc ?? new Date();
  const todayIst = getIstDateContext(nowUtc).calendarDateIst;
  const horizonDays = Math.min(
    policy.maxHorizonDays,
    Math.max(1, params.horizonDaysOverride ?? policy.defaultHorizonDays)
  );
  const effectiveStart =
    diffDaysLocalDate(todayIst, template.startDateLocal) < 0 ? todayIst : template.startDateLocal;
  const horizonEndLocal = addDaysLocalDate(todayIst, horizonDays - 1);

  const candidateDates = expandEligibleLocalDates({
    startDateLocal: effectiveStart,
    endDateLocal: template.endDateLocal,
    weekdays: template.weekdays,
    horizonEndLocal,
  });

  if (candidateDates.length === 0) return { createdCount: 0, updatedCount: 0 };

  const exceptions = await CommuteExceptionModel.find({
    scheduledCommuteId: template._id,
    localDate: { $in: candidateDates },
  }).lean();
  const excByDate = new Map(exceptions.map((e) => [e.localDate, e]));

  let createdCount = 0;
  let updatedCount = 0;

  for (const localDate of candidateDates) {
    const exc = excByDate.get(localDate);
    if (exc?.exceptionType === "skip") {
      continue;
    }

    const effectiveTime = exc?.overrideLocalTimeHHMM ?? template.localTimeHHMM;
    const effectiveFlex = exc?.overrideDepartureFlexMinutes ?? template.departureFlexMinutes;
    const effectiveDestPoint = exc?.overrideDestinationPoint ?? template.destinationPoint;
    const effectiveDestArea = exc?.overrideDestinationDisplayArea ?? template.destinationDisplayArea;
    const effectivePref = exc?.overrideRidePreference ?? template.ridePreference;

    const { utcDate: desiredDepartureUtc, serviceDateIst } = zonedWallClockToUtc(
      localDate,
      effectiveTime,
      template.timezone
    );
    const windowStartUtc = new Date(desiredDepartureUtc.getTime() - effectiveFlex * 60_000);
    const windowEndUtc = new Date(desiredDepartureUtc.getTime() + effectiveFlex * 60_000);
    const matchWindowOpensUtc = new Date(
      desiredDepartureUtc.getTime() - policy.matchingLeadMinutes * 60_000
    );
    const dispatchWindowOpensUtc = new Date(
      desiredDepartureUtc.getTime() - policy.dispatchLeadMinutes * 60_000
    );
    const expiresAtUtc = new Date(windowEndUtc.getTime() + 15 * 60_000);
    if (expiresAtUtc.getTime() <= nowUtc.getTime()) {
      continue; // Never materialize already past windows
    }

    const occurrenceKey = `${String(template._id)}:${template.legLabel}:${localDate}`;
    const existing = await CommuteOccurrenceModel.findOne({ occurrenceKey });
    if (!existing) {
      const occCode = `OCC-${template.dataMode === "REAL" ? "RL" : "SIM"}-${crypto
        .randomBytes(3)
        .toString("hex")
        .toUpperCase()}`;
      const nextActionAtUtc =
        template.remindersEnabled &&
        desiredDepartureUtc.getTime() - template.reminderLeadMinutes * 60_000 < matchWindowOpensUtc.getTime()
          ? new Date(desiredDepartureUtc.getTime() - template.reminderLeadMinutes * 60_000)
          : matchWindowOpensUtc;

      try {
        await CommuteOccurrenceModel.create({
          occurrenceCode: occCode,
          occurrenceKey,
          scheduledCommuteId: template._id,
          templateVersionGenerated: template.templateVersion,
          passengerUserId: template.passengerUserId,
          legLabel: template.legLabel,
          direction: template.direction,
          dispatchSupported: template.dispatchSupported,
          dataMode: template.dataMode,
          timezone: template.timezone,
          localDate,
          serviceDateIst,
          localTimeHHMM: effectiveTime,
          desiredDepartureUtc,
          windowStartUtc,
          windowEndUtc,
          matchWindowOpensUtc,
          dispatchWindowOpensUtc,
          expiresAtUtc,
          nextActionAtUtc,
          corridorId: template.corridorId,
          stationId: template.stationId,
          stationCode: template.stationCode,
          pickupZoneId: template.pickupZoneId,
          pickupZoneCode: template.pickupZoneCode,
          destinationPoint: effectiveDestPoint,
          destinationDisplayArea: effectiveDestArea,
          partySize: template.partySize,
          ridePreference: effectivePref,
          maxExtraDetourMinutes: template.maxExtraDetourMinutes,
          maxExtraDetourMeters: template.maxExtraDetourMeters,
          maxEstimatedFarePaise: template.maxEstimatedFarePaise ?? null,
          preferredVehicleCategory: template.preferredVehicleCategory ?? null,
          accessibilityRequired: template.accessibilityRequired,
          remindersEnabled: template.remindersEnabled,
          reminderLeadMinutes: template.reminderLeadMinutes,
          reminderEventKey: `commute-rem:${occurrenceKey}`,
          hasDateOverride: Boolean(exc),
          handoffIdempotencyKey: `handoff:${occurrenceKey}:v${template.templateVersion}`,
          status: "planned",
          active: true,
          version: 1,
        });
        createdCount += 1;
      } catch (err: unknown) {
        if ((err as { code?: number })?.code !== 11000) throw err;
      }
    } else if (
      existing.active &&
      !existing.hasDateOverride &&
      ["planned", "review_available", "consented"].includes(existing.status) &&
      existing.templateVersionGenerated < template.templateVersion
    ) {
      // Material template update invalidates stale unconsented/consented planning quotes cleanly without creating duplicate rows
      const res = await CommuteOccurrenceModel.findOneAndUpdate(
        {
          _id: existing._id,
          active: true,
          status: { $in: ["planned", "review_available", "consented"] },
        },
        {
          $set: {
            templateVersionGenerated: template.templateVersion,
            direction: template.direction,
            dispatchSupported: template.dispatchSupported,
            stationId: template.stationId,
            stationCode: template.stationCode,
            pickupZoneId: template.pickupZoneId,
            pickupZoneCode: template.pickupZoneCode,
            destinationPoint: effectiveDestPoint,
            destinationDisplayArea: effectiveDestArea,
            localTimeHHMM: effectiveTime,
            desiredDepartureUtc,
            windowStartUtc,
            windowEndUtc,
            matchWindowOpensUtc,
            dispatchWindowOpensUtc,
            expiresAtUtc,
            serviceDateIst,
            partySize: template.partySize,
            ridePreference: effectivePref,
            maxExtraDetourMinutes: template.maxExtraDetourMinutes,
            maxExtraDetourMeters: template.maxExtraDetourMeters,
            maxEstimatedFarePaise: template.maxEstimatedFarePaise ?? null,
            preferredVehicleCategory: template.preferredVehicleCategory ?? null,
            accessibilityRequired: template.accessibilityRequired,
            remindersEnabled: template.remindersEnabled,
            reminderLeadMinutes: template.reminderLeadMinutes,
            reviewSnapshot: null,
            perOccurrenceConsentGranted: false,
            consentedAtUtc: null,
            consentedQuoteHash: null,
            consentedOption: null,
            status: "planned",
            handoffIdempotencyKey: `handoff:${occurrenceKey}:v${template.templateVersion}`,
          },
          $inc: { version: 1 },
        },
        { new: true }
      );
      if (res) updatedCount += 1;
    }
  }

  return { createdCount, updatedCount };
}

export interface CreateScheduledCommuteInput {
  nickname: string;
  legLabel: CommuteLegLabel;
  direction: CommuteDirection;
  timezone?: string;
  weekdays: number[];
  localTimeHHMM: string;
  startDateLocal: string;
  endDateLocal?: string;
  departureFlexMinutes?: number;
  stationCode: string;
  pickupZoneCode: string;
  destinationLat: number;
  destinationLng: number;
  destinationDisplayArea: string;
  partySize: number;
  ridePreference: CommuteRidePreference;
  maxExtraDetourMinutes?: number;
  maxExtraDetourMeters?: number;
  maxEstimatedFarePaise?: number | null;
  preferredVehicleCategory?: VehicleCategory | null;
  accessibilityRequired?: boolean;
  remindersEnabled?: boolean;
  reminderLeadMinutes?: number;
  planningConsentGranted: boolean;
  institutionLabel?: string | null;
  idempotencyKey?: string;
}

export async function createScheduledCommute(
  passengerUserId: string | mongoose.Types.ObjectId,
  input: CreateScheduledCommuteInput,
  correlationId?: string,
  nowUtc: Date = new Date()
) {
  if (!input.planningConsentGranted) {
    throw new AppError(
      "Explicit consent to recurring commute planning is required.",
      400,
      "PLANNING_CONSENT_REQUIRED"
    );
  }

  const idem = await checkCommuteIdempotency({
    actorUserId: passengerUserId,
    operation: "create_scheduled_commute",
    idempotencyKey: input.idempotencyKey,
    payload: input,
  });
  if (idem.hit) {
    return { ...idem.body, idempotentReplay: true };
  }

  const policy = await getOrCreateActiveCommutePolicy("SIMULATED");
  const gate = await evaluateRealCommuteGate(policy);
  const dataMode = gate.effectiveMode;

  const tz = assertValidIanaTimezone(input.timezone ?? "Asia/Kolkata");
  if (!policy.supportedTimezones.includes(tz)) {
    throw new AppError(`Timezone '${tz}' is not currently supported.`, 400, "UNSUPPORTED_TIMEZONE");
  }
  parseStrictLocalDate(input.startDateLocal);
  parseLocalTimeHHMM(input.localTimeHHMM);

  const endDateLocal =
    input.endDateLocal?.trim() ||
    addDaysLocalDate(input.startDateLocal, policy.maxTemplateValidityDays - 1);
  parseStrictLocalDate(endDateLocal);

  const validitySpan = diffDaysLocalDate(input.startDateLocal, endDateLocal);
  if (validitySpan < 0 || validitySpan > policy.maxTemplateValidityDays) {
    throw new AppError(
      `Validity period must fall between 1 and ${policy.maxTemplateValidityDays} days.`,
      400,
      "INVALID_VALIDITY_SPAN"
    );
  }

  const activeTemplatesCount = await ScheduledCommuteModel.countDocuments({
    passengerUserId,
    status: { $in: ["active", "paused"] },
  });
  if (activeTemplatesCount >= 12) {
    throw new AppError(
      "Maximum of 12 active or paused commute templates reached; archive an unused schedule first.",
      429,
      "TOO_MANY_COMMUTE_TEMPLATES"
    );
  }

  validateCoordinates(input.destinationLat, input.destinationLng);
  if (!isWithinBengaluruBounds(input.destinationLat, input.destinationLng)) {
    throw new AppError(
      "Destination coordinates fall outside the Bengaluru service area.",
      400,
      "OUT_OF_CORRIDOR_BOUNDS"
    );
  }

  const { station, zone } = await validateActiveStationAndZoneForCommute({
    stationCode: input.stationCode,
    pickupZoneCode: input.pickupZoneCode,
    dataMode,
  });

  const dispatchSupported = isDirectionDispatchSupported(input.direction, policy);
  const commuteCode = `CMP-${dataMode === "REAL" ? "RL" : "SIM"}-${crypto
    .randomBytes(3)
    .toString("hex")
    .toUpperCase()}`;

  const tpl = await ScheduledCommuteModel.create({
    commuteCode,
    passengerUserId,
    nickname: input.nickname.trim(),
    legLabel: input.legLabel,
    direction: input.direction,
    dispatchSupported,
    dataMode,
    status: "active",
    templateVersion: 1,
    timezone: tz,
    weekdays: Array.from(new Set(input.weekdays)).sort((a, b) => a - b),
    localTimeHHMM: input.localTimeHHMM,
    startDateLocal: input.startDateLocal,
    endDateLocal,
    departureFlexMinutes: input.departureFlexMinutes ?? 10,
    corridorId: station.corridorId,
    stationId: station._id,
    stationCode: station.stationCode,
    pickupZoneId: zone._id,
    pickupZoneCode: zone.zoneCode,
    destinationPoint: {
      type: "Point",
      coordinates: [input.destinationLng, input.destinationLat],
    },
    destinationDisplayArea: input.destinationDisplayArea.trim(),
    partySize: input.partySize,
    ridePreference: input.ridePreference,
    maxExtraDetourMinutes: input.maxExtraDetourMinutes ?? 10,
    maxExtraDetourMeters: input.maxExtraDetourMeters ?? 2500,
    maxEstimatedFarePaise: input.maxEstimatedFarePaise ?? null,
    preferredVehicleCategory: input.preferredVehicleCategory ?? null,
    accessibilityRequired: Boolean(input.accessibilityRequired),
    remindersEnabled: input.remindersEnabled ?? true,
    reminderLeadMinutes: input.reminderLeadMinutes ?? policy.reminderLeadMinutes,
    planningConsentGranted: true,
    planningConsentedAtUtc: nowUtc,
    policyVersionTag: policy.versionTag,
    institutionLabel: input.institutionLabel?.trim() || null,
  });

  const mat = await materializeOccurrencesForTemplate({ template: tpl, nowUtc });

  await recordAuditLog({
    actorUserId: String(passengerUserId),
    actorRole: "passenger",
    actionType: "COMMUTE_TEMPLATE_CREATED",
    targetResource: "ScheduledCommutes",
    targetId: String(tpl._id),
    safeMetadata: {
      commuteCode: tpl.commuteCode,
      direction: tpl.direction,
      dispatchSupported: tpl.dispatchSupported,
      stationCode: tpl.stationCode,
      materializedCount: mat.createdCount,
    },
    correlationId,
    result: "success",
  });

  emitCommuteScopedUpdate({
    userIds: [passengerUserId],
    eventName: "commute.occurrence.updated",
    commuteId: tpl._id,
    status: tpl.status,
    version: tpl.templateVersion,
    dataMode: tpl.dataMode,
    nowUtc,
  });

  const body = {
    commute: sanitizeTemplateForPassenger(tpl),
    materializedCount: mat.createdCount,
    idempotentReplay: false,
  };
  await saveCommuteIdempotency({
    actorUserId: passengerUserId,
    operation: "create_scheduled_commute",
    idempotencyKey: input.idempotencyKey,
    fingerprint: idem.fingerprint,
    statusCode: 201,
    body: JSON.parse(JSON.stringify(body)),
  });
  return body;
}

export async function listPassengerCommutes(passengerUserId: string | mongoose.Types.ObjectId) {
  const docs = await ScheduledCommuteModel.find({
    passengerUserId,
    status: { $ne: "archived" },
  })
    .sort({ updatedAt: -1 })
    .limit(20)
    .lean();
  return docs.map(sanitizeTemplateForPassenger);
}

export async function getPassengerCommuteById(
  passengerUserId: string | mongoose.Types.ObjectId,
  commuteId: string
) {
  if (!mongoose.Types.ObjectId.isValid(commuteId)) {
    throw new AppError("Invalid commute template identifier.", 400, "INVALID_ID");
  }
  const tpl = await ScheduledCommuteModel.findById(commuteId).lean();
  if (!tpl) throw new AppError("Commute template not found.", 404, "COMMUTE_NOT_FOUND");
  if (String(tpl.passengerUserId) !== String(passengerUserId)) {
    throw new AppError("Forbidden.", 403, "FORBIDDEN_COMMUTE");
  }
  return sanitizeTemplateForPassenger(tpl);
}

export async function updateScheduledCommute(
  passengerUserId: string | mongoose.Types.ObjectId,
  commuteId: string,
  expectedVersion: number,
  updates: Partial<{
    nickname: string;
    weekdays: number[];
    localTimeHHMM: string;
    endDateLocal: string;
    departureFlexMinutes: number;
    ridePreference: CommuteRidePreference;
    maxExtraDetourMinutes: number;
    maxExtraDetourMeters: number;
    maxEstimatedFarePaise: number | null;
    remindersEnabled: boolean;
    reminderLeadMinutes: number;
  }>,
  correlationId?: string,
  nowUtc: Date = new Date()
) {
  if (!mongoose.Types.ObjectId.isValid(commuteId)) {
    throw new AppError("Invalid commute ID.", 400, "INVALID_ID");
  }
  const existing = await ScheduledCommuteModel.findById(commuteId);
  if (!existing) throw new AppError("Commute template not found.", 404, "COMMUTE_NOT_FOUND");
  if (String(existing.passengerUserId) !== String(passengerUserId)) {
    throw new AppError("Forbidden.", 403, "FORBIDDEN_COMMUTE");
  }
  if (existing.status === "archived") {
    throw new AppError("Archived commute templates cannot be modified.", 409, "COMMUTE_ARCHIVED");
  }

  const policy = await getOrCreateActiveCommutePolicy(existing.dataMode);
  if (updates.localTimeHHMM) parseLocalTimeHHMM(updates.localTimeHHMM);
  if (updates.endDateLocal) {
    parseStrictLocalDate(updates.endDateLocal);
    const span = diffDaysLocalDate(existing.startDateLocal, updates.endDateLocal);
    if (span < 0 || span > policy.maxTemplateValidityDays) {
      throw new AppError("Updated endDateLocal falls outside allowed validity.", 400, "INVALID_VALIDITY_SPAN");
    }
  }

  const setFields: Record<string, unknown> = {};
  if (updates.nickname !== undefined) setFields.nickname = updates.nickname.trim();
  if (updates.weekdays !== undefined) {
    setFields.weekdays = Array.from(new Set(updates.weekdays)).sort((a, b) => a - b);
  }
  if (updates.localTimeHHMM !== undefined) setFields.localTimeHHMM = updates.localTimeHHMM;
  if (updates.endDateLocal !== undefined) setFields.endDateLocal = updates.endDateLocal;
  if (updates.departureFlexMinutes !== undefined) {
    setFields.departureFlexMinutes = updates.departureFlexMinutes;
  }
  if (updates.ridePreference !== undefined) setFields.ridePreference = updates.ridePreference;
  if (updates.maxExtraDetourMinutes !== undefined) {
    setFields.maxExtraDetourMinutes = updates.maxExtraDetourMinutes;
  }
  if (updates.maxExtraDetourMeters !== undefined) {
    setFields.maxExtraDetourMeters = updates.maxExtraDetourMeters;
  }
  if (updates.maxEstimatedFarePaise !== undefined) {
    setFields.maxEstimatedFarePaise = updates.maxEstimatedFarePaise;
  }
  if (updates.remindersEnabled !== undefined) setFields.remindersEnabled = updates.remindersEnabled;
  if (updates.reminderLeadMinutes !== undefined) {
    setFields.reminderLeadMinutes = updates.reminderLeadMinutes;
  }

  const updated = await ScheduledCommuteModel.findOneAndUpdate(
    { _id: existing._id, passengerUserId, templateVersion: expectedVersion },
    { $set: setFields, $inc: { templateVersion: 1 } },
    { new: true }
  );
  if (!updated) {
    throw new AppError(
      "Schedule template version conflict; refresh and retry.",
      409,
      "TEMPLATE_VERSION_CONFLICT"
    );
  }

  // Cancel removed future weekday occurrences that are not handed off or fulfilled
  const todayIst = getIstDateContext(nowUtc).calendarDateIst;
  const horizonEndLocal = addDaysLocalDate(todayIst, policy.defaultHorizonDays - 1);
  const validDates = new Set(
    expandEligibleLocalDates({
      startDateLocal:
        diffDaysLocalDate(todayIst, updated.startDateLocal) < 0 ? todayIst : updated.startDateLocal,
      endDateLocal: updated.endDateLocal,
      weekdays: updated.weekdays,
      horizonEndLocal,
    })
  );
  await CommuteOccurrenceModel.updateMany(
    {
      scheduledCommuteId: updated._id,
      active: true,
      hasDateOverride: false,
      status: { $in: ["planned", "review_available", "consented"] },
      localDate: { $nin: Array.from(validDates) },
    },
    {
      $set: {
        status: "cancelled",
        active: false,
        closedReason: "Removed by recurring series update.",
      },
      $inc: { version: 1 },
    }
  );

  const mat = await materializeOccurrencesForTemplate({ template: updated, nowUtc });

  await recordAuditLog({
    actorUserId: String(passengerUserId),
    actorRole: "passenger",
    actionType: "COMMUTE_TEMPLATE_UPDATED",
    targetResource: "ScheduledCommutes",
    targetId: String(updated._id),
    safeMetadata: { templateVersion: updated.templateVersion, updatedCount: mat.updatedCount },
    correlationId,
    result: "success",
  });

  emitCommuteScopedUpdate({
    userIds: [passengerUserId],
    eventName: "commute.occurrence.updated",
    commuteId: updated._id,
    status: updated.status,
    version: updated.templateVersion,
    dataMode: updated.dataMode,
    nowUtc,
  });

  return {
    commute: sanitizeTemplateForPassenger(updated),
    reconciled: mat,
  };
}

export async function duplicateScheduledCommute(
  passengerUserId: string | mongoose.Types.ObjectId,
  commuteId: string,
  overrides: { nickname?: string; legLabel?: CommuteLegLabel; localTimeHHMM?: string } = {},
  nowUtc: Date = new Date()
) {
  if (!mongoose.Types.ObjectId.isValid(commuteId)) {
    throw new AppError("Invalid commute ID.", 400, "INVALID_ID");
  }
  const source = await ScheduledCommuteModel.findOne({
    _id: commuteId,
    passengerUserId,
  }).lean();
  if (!source) throw new AppError("Source commute template not found.", 404, "COMMUTE_NOT_FOUND");

  const dup = await createScheduledCommute(
    passengerUserId,
    {
      nickname: overrides.nickname ?? `${source.nickname} (Copy)`,
      legLabel: overrides.legLabel ?? source.legLabel,
      direction: source.direction,
      timezone: source.timezone,
      weekdays: source.weekdays,
      localTimeHHMM: overrides.localTimeHHMM ?? source.localTimeHHMM,
      startDateLocal: source.startDateLocal,
      endDateLocal: source.endDateLocal,
      departureFlexMinutes: source.departureFlexMinutes,
      stationCode: source.stationCode,
      pickupZoneCode: source.pickupZoneCode,
      destinationLat: source.destinationPoint.coordinates[1],
      destinationLng: source.destinationPoint.coordinates[0],
      destinationDisplayArea: source.destinationDisplayArea,
      partySize: source.partySize,
      ridePreference: source.ridePreference,
      maxExtraDetourMinutes: source.maxExtraDetourMinutes,
      maxExtraDetourMeters: source.maxExtraDetourMeters,
      maxEstimatedFarePaise: source.maxEstimatedFarePaise ?? null,
      preferredVehicleCategory: source.preferredVehicleCategory ?? null,
      accessibilityRequired: source.accessibilityRequired,
      remindersEnabled: source.remindersEnabled,
      reminderLeadMinutes: source.reminderLeadMinutes,
      planningConsentGranted: true,
      institutionLabel: source.institutionLabel ?? null,
    },
    undefined,
    nowUtc
  );
  await ScheduledCommuteModel.updateOne(
    { _id: (dup as { commute: { id: string } }).commute.id },
    { $set: { duplicatedFromCommuteId: source._id } }
  );
  return dup;
}

export async function pauseScheduledCommute(
  passengerUserId: string | mongoose.Types.ObjectId,
  commuteId: string,
  pauseUntilDateLocal?: string | null,
  nowUtc: Date = new Date()
) {
  if (!mongoose.Types.ObjectId.isValid(commuteId)) {
    throw new AppError("Invalid commute ID.", 400, "INVALID_ID");
  }
  if (pauseUntilDateLocal) parseStrictLocalDate(pauseUntilDateLocal);

  const updated = await ScheduledCommuteModel.findOneAndUpdate(
    { _id: commuteId, passengerUserId, status: { $in: ["active", "paused"] } },
    {
      $set: {
        status: "paused",
        pauseUntilDateLocal: pauseUntilDateLocal ?? null,
        pausedAtUtc: nowUtc,
      },
      $inc: { templateVersion: 1 },
    },
    { new: true }
  );
  if (!updated) throw new AppError("Commute template not found or archived.", 404, "COMMUTE_NOT_FOUND");

  // Suppress unconsented/pre-handoff future occurrences without disturbing handed-off/live Phase 8 rides
  await CommuteOccurrenceModel.updateMany(
    {
      scheduledCommuteId: updated._id,
      active: true,
      status: { $in: ["planned", "review_available", "consented"] },
    },
    {
      $set: {
        status: "cancelled",
        active: false,
        closedReason: "Parent commute template paused by passenger.",
        nextActionAtUtc: null,
      },
      $inc: { version: 1 },
    }
  );

  emitCommuteScopedUpdate({
    userIds: [passengerUserId],
    eventName: "commute.occurrence.updated",
    commuteId: updated._id,
    status: "paused",
    version: updated.templateVersion,
    dataMode: updated.dataMode,
    nowUtc,
  });

  return sanitizeTemplateForPassenger(updated);
}

export async function resumeScheduledCommute(
  passengerUserId: string | mongoose.Types.ObjectId,
  commuteId: string,
  nowUtc: Date = new Date()
) {
  if (!mongoose.Types.ObjectId.isValid(commuteId)) {
    throw new AppError("Invalid commute ID.", 400, "INVALID_ID");
  }
  const tpl = await ScheduledCommuteModel.findOne({ _id: commuteId, passengerUserId });
  if (!tpl) throw new AppError("Commute template not found.", 404, "COMMUTE_NOT_FOUND");
  if (tpl.status === "archived") {
    throw new AppError("Archived commute templates cannot be resumed; duplicate instead.", 409, "COMMUTE_ARCHIVED");
  }

  // Re-reactivate previously pause-cancelled unskipped dates idempotently inside bounded horizon
  tpl.status = "active";
  tpl.pauseUntilDateLocal = null;
  tpl.pausedAtUtc = null;
  tpl.templateVersion += 1;
  await tpl.save();

  await CommuteOccurrenceModel.updateMany(
    {
      scheduledCommuteId: tpl._id,
      status: "cancelled",
      closedReason: "Parent commute template paused by passenger.",
      expiresAtUtc: { $gt: nowUtc },
    },
    {
      $set: {
        status: "planned",
        active: true,
        closedReason: null,
        reviewSnapshot: null,
        perOccurrenceConsentGranted: false,
        consentedAtUtc: null,
        consentedQuoteHash: null,
      },
      $inc: { version: 1 },
    }
  );

  const mat = await materializeOccurrencesForTemplate({ template: tpl, nowUtc });
  emitCommuteScopedUpdate({
    userIds: [passengerUserId],
    eventName: "commute.occurrence.updated",
    commuteId: tpl._id,
    status: "active",
    version: tpl.templateVersion,
    dataMode: tpl.dataMode,
    nowUtc,
  });

  return {
    commute: sanitizeTemplateForPassenger(tpl),
    materialized: mat,
  };
}

export async function archiveScheduledCommute(
  passengerUserId: string | mongoose.Types.ObjectId,
  commuteId: string,
  nowUtc: Date = new Date()
) {
  if (!mongoose.Types.ObjectId.isValid(commuteId)) {
    throw new AppError("Invalid commute ID.", 400, "INVALID_ID");
  }
  const updated = await ScheduledCommuteModel.findOneAndUpdate(
    { _id: commuteId, passengerUserId },
    {
      $set: { status: "archived", archivedAtUtc: nowUtc },
      $inc: { templateVersion: 1 },
    },
    { new: true }
  );
  if (!updated) throw new AppError("Commute template not found.", 404, "COMMUTE_NOT_FOUND");

  await CommuteOccurrenceModel.updateMany(
    {
      scheduledCommuteId: updated._id,
      active: true,
      status: { $in: ["planned", "review_available", "consented"] },
    },
    {
      $set: {
        status: "cancelled",
        active: false,
        closedReason: "Parent commute template archived.",
        nextActionAtUtc: null,
      },
      $inc: { version: 1 },
    }
  );

  const activeHandedOffCount = await CommuteOccurrenceModel.countDocuments({
    scheduledCommuteId: updated._id,
    active: true,
    status: { $in: ["handoff_pending", "handed_off"] },
  });

  emitCommuteScopedUpdate({
    userIds: [passengerUserId],
    eventName: "commute.occurrence.updated",
    commuteId: updated._id,
    status: "archived",
    version: updated.templateVersion,
    dataMode: updated.dataMode,
    nowUtc,
  });

  return {
    commute: sanitizeTemplateForPassenger(updated),
    liveRidesPreservedCount: activeHandedOffCount,
    notice:
      activeHandedOffCount > 0
        ? "Template archived; existing active dispatched ride(s) remain intact under Phase 8 ride rules."
        : "Template archived cleanly.",
  };
}
