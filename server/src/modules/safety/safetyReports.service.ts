import crypto from "node:crypto";
import mongoose from "mongoose";
import { AppError } from "../../middleware/errorHandler.js";
import { sanitizePlainText } from "../../middleware/sanitize.js";
import { DriverProfileModel } from "../../models/DriverProfile.model.js";
import { MobilityOperatorModel } from "../../models/MobilityOperator.model.js";
import { RideModel } from "../../models/Ride.model.js";
import { RideParticipantModel } from "../../models/RideParticipant.model.js";
import {
  SafetyReportModel,
  type SafetyReportCategory,
  type SafetyReportStatus,
} from "../../models/SafetyReport.model.js";
import { SupportTicketModel } from "../../models/SupportTicket.model.js";
import { recordAuditLog } from "../../services/audit.service.js";
import { emitToUser } from "../../sockets/index.js";
import { evaluateExternalSafetyGate } from "./safetyPolicy.service.js";
import { checkSafetyIdempotency, saveSafetyIdempotency } from "./safetyTokens.service.js";

const ALLOWED_REPORT_TRANSITIONS: Record<SafetyReportStatus, SafetyReportStatus[]> = {
  submitted: ["under_review", "awaiting_information", "resolved", "closed", "withdrawn"],
  under_review: ["awaiting_information", "resolved", "closed"],
  awaiting_information: ["under_review", "resolved", "closed", "withdrawn"],
  resolved: ["closed", "under_review"],
  closed: [],
  withdrawn: [],
};

function sanitizeReportForReporter(r: Record<string, unknown>) {
  return {
    id: String(r._id),
    reportCode: r.reportCode,
    dataMode: r.dataMode,
    rideId: r.rideId ? String(r.rideId) : null,
    category: r.category,
    summaryTitle: r.summaryTitle,
    descriptionPlainText: r.descriptionPlainText,
    status: r.status,
    escalated: Boolean(r.escalated),
    // internalNotes are strictly omitted from reporter responses
    publicResponses: Array.isArray(r.publicResponses) ? r.publicResponses : [],
    statusHistory: Array.isArray(r.statusHistory) ? r.statusHistory.map(({toStatus,atUtc})=>({toStatus,atUtc})) : [],
    evidenceAttachmentAvailable: Boolean(r.evidenceAttachmentAvailable),
    version: Number(r.version ?? 1),
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

function sanitizeReportForAdmin(r: Record<string, unknown>) {
  return {
    ...sanitizeReportForReporter(r),
    statusHistory:r.statusHistory,
    reporterUserId: String(r.reporterUserId),
    reporterRole: r.reporterRole,
    operatorId: r.operatorId ? String(r.operatorId) : null,
    assignedAdminId: r.assignedAdminId ? String(r.assignedAdminId) : null,
    internalNotes: Array.isArray(r.internalNotes)
      ? r.internalNotes.map((n) => ({
          authorAdminId: String((n as { authorAdminId?: unknown }).authorAdminId),
          note: (n as { note?: string }).note ?? "",
          createdAtUtc: (n as { createdAtUtc?: Date }).createdAtUtc,
        }))
      : [],
  };
}

function sanitizeTicket(t: Record<string, unknown>) {
  return {
    id: String(t._id),
    ticketCode: t.ticketCode,
    dataMode: t.dataMode,
    ownerRole: t.ownerRole,
    rideId: t.rideId ? String(t.rideId) : null,
    category: t.category,
    subject: t.subject,
    messagePlainText: t.messagePlainText,
    status: t.status,
    publicResponses: Array.isArray(t.publicResponses) ? t.publicResponses : [],
    version: Number(t.version ?? 1),
    createdAt: t.createdAt,
  };
}

export async function createSafetyReport(params: {
  actorUserId: string;
  actorRole: "passenger" | "driver";
  rideId?: string | null;
  category: SafetyReportCategory;
  summaryTitle: string;
  description: string;
  idempotencyKey?: string;
  correlationId?: string;
  nowUtc?: Date;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  const idem = await checkSafetyIdempotency({
    actorUserId: params.actorUserId,
    operation: "create_safety_report",
    idempotencyKey: params.idempotencyKey,
    payload: {
      rideId: params.rideId ?? null,
      category: params.category,
      summaryTitle: params.summaryTitle,
      description: params.description,
    },
  });
  if (idem.hit) {
    return { replayed: true, statusCode: idem.statusCode, ...idem.body };
  }

  const gate = await evaluateExternalSafetyGate();
  let rideObjectId: mongoose.Types.ObjectId | null = null;
  let operatorObjectId: mongoose.Types.ObjectId | null = null;

  if (params.rideId) {
    if (!mongoose.Types.ObjectId.isValid(params.rideId)) {
      throw new AppError("Invalid ride ID.", 400, "INVALID_ID");
    }
    const ride = await RideModel.findById(params.rideId).lean();
    if (!ride || ride.dataMode !== "SIMULATED") {
      throw new AppError("Ride not found.", 404, "RIDE_NOT_FOUND");
    }
    if (params.actorRole === "driver") {
      if (String(ride.driverUserId) !== String(params.actorUserId)) {
        throw new AppError("You cannot report a ride you are not assigned to.", 403, "FORBIDDEN");
      }
    } else {
      const part = await RideParticipantModel.exists({
        rideId: ride._id,
        passengerUserId: params.actorUserId,
      });
      if (!part) {
        throw new AppError("You cannot report a ride you did not participate in.", 403, "FORBIDDEN");
      }
    }
    rideObjectId = ride._id;
    operatorObjectId = ride.operatorId ?? null;
  }

  const summaryTitle = sanitizePlainText(params.summaryTitle).slice(0, 140);
  const descriptionPlainText = sanitizePlainText(params.description).slice(0, 1500);
  if (summaryTitle.length < 4 || descriptionPlainText.length < 10) {
    throw new AppError(
      "Safety report requires a concise summary and at least 10 characters of detail.",
      400,
      "INVALID_REPORT_CONTENT"
    );
  }

  const reportCode = `SRP-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
  const created = await SafetyReportModel.create({
    reportCode,
    dataMode: "SIMULATED",
    reporterUserId: params.actorUserId,
    reporterRole: params.actorRole,
    rideId: rideObjectId,
    operatorId: operatorObjectId,
    category: params.category,
    summaryTitle,
    descriptionPlainText,
    status: "submitted",
    escalated: params.category === "harassment" || params.category === "unsafe_pickup",
    statusHistory: [
      {
        fromStatus: "none",
        toStatus: "submitted",
        actorRole: params.actorRole,
        reason: "Submitted by participant.",
        atUtc: nowUtc,
      },
    ],
    evidenceAttachmentAvailable: false,
    idempotencyKey: params.idempotencyKey ?? null,
    retentionExpiresAtUtc: new Date(nowUtc.getTime() + 180 * 86_400_000),
    version: 1,
  });

  await recordAuditLog({
    actorUserId: params.actorUserId,
    actorRole: params.actorRole,
    actionType: "SAFETY_REPORT_CREATED",
    targetResource: "SafetyReports",
    targetId: String(created._id),
    safeMetadata: {
      reportCode,
      category: params.category,
      escalated: created.escalated,
      dataMode: "SIMULATED",
    },
    correlationId: params.correlationId,
    result: "success",
  });

  emitToUser(params.actorUserId, "safety.report.updated", {
    reportId: String(created._id),
    reportCode,
    status: created.status,
    atUtc: nowUtc.toISOString(),
  });

  const body = {
    report: sanitizeReportForReporter(created.toObject() as unknown as Record<string, unknown>),
    evidenceAttachmentAvailable: false,
    attachmentNotice: gate.privateAttachmentBlocker,
  };

  await saveSafetyIdempotency({
    actorUserId: params.actorUserId,
    operation: "create_safety_report",
    idempotencyKey: params.idempotencyKey,
    requestHash: idem.requestHash,
    statusCode: 201,
    body,
  });

  return { replayed: false, statusCode: 201, ...body };
}

export async function listMyReports(reporterUserId: string) {
  const rows = await SafetyReportModel.find({ reporterUserId })
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();
  return rows.map((r) => sanitizeReportForReporter(r as unknown as Record<string, unknown>));
}

export async function getMyReportById(reporterUserId: string, reportId: string) {
  if (!mongoose.Types.ObjectId.isValid(reportId)) {
    throw new AppError("Invalid report ID.", 400, "INVALID_ID");
  }
  const row = await SafetyReportModel.findOne({
    _id: reportId,
    reporterUserId,
  }).lean();
  if (!row) {
    throw new AppError("Safety report not found.", 404, "REPORT_NOT_FOUND");
  }
  return sanitizeReportForReporter(row as unknown as Record<string, unknown>);
}

export async function replyToMyReport(params: {
  reporterUserId: string;
  reportId: string;
  message: string;
  nowUtc?: Date;
}) {
  if (!mongoose.Types.ObjectId.isValid(params.reportId)) {
    throw new AppError("Invalid report ID.", 400, "INVALID_ID");
  }
  const cleanMsg = sanitizePlainText(params.message).slice(0, 600);
  if (cleanMsg.length < 2) {
    throw new AppError("Reply message is too short.", 400, "INVALID_MESSAGE");
  }
  const nowUtc = params.nowUtc ?? new Date();
  const updated = await SafetyReportModel.findOneAndUpdate(
    {
      _id: params.reportId,
      reporterUserId: params.reporterUserId,
      status: { $nin: ["closed", "withdrawn"] },
    },
    {
      $push: {
        publicResponses: {
          authorRole: "reporter",
          message: cleanMsg,
          createdAtUtc: nowUtc,
        },
      },
      $inc: { version: 1 },
    },
    { new: true }
  ).lean();
  if (!updated) {
    throw new AppError("Report not found or already closed.", 409, "REPORT_NOT_EDITABLE");
  }
  return sanitizeReportForReporter(updated as unknown as Record<string, unknown>);
}

export async function withdrawMyReport(params: {
  reporterUserId: string;
  reportId: string;
  reason?: string;
  correlationId?: string;
  nowUtc?: Date;
}) {
  if (!mongoose.Types.ObjectId.isValid(params.reportId)) {
    throw new AppError("Invalid report ID.", 400, "INVALID_ID");
  }
  const nowUtc = params.nowUtc ?? new Date();
  const existing = await SafetyReportModel.findOne({
    _id: params.reportId,
    reporterUserId: params.reporterUserId,
  }).lean();
  if (!existing) {
    throw new AppError("Safety report not found.", 404, "REPORT_NOT_FOUND");
  }
  if (!ALLOWED_REPORT_TRANSITIONS[existing.status].includes("withdrawn")) {
    throw new AppError(
      `Report cannot be withdrawn from status ${existing.status}.`,
      409,
      "INVALID_REPORT_TRANSITION"
    );
  }
  const cleanReason = params.reason
    ? sanitizePlainText(params.reason).slice(0, 240)
    : "Withdrawn by reporter.";
  const updated = await SafetyReportModel.findOneAndUpdate(
    { _id: existing._id, version: existing.version },
    {
      $set: { status: "withdrawn" },
      $push: {
        statusHistory: {
          fromStatus: existing.status,
          toStatus: "withdrawn",
          actorRole: existing.reporterRole,
          reason: cleanReason,
          atUtc: nowUtc,
        },
      },
      $inc: { version: 1 },
    },
    { new: true }
  ).lean();
  if (!updated) {
    throw new AppError("Version conflict withdrawing report.", 409, "CONFLICT");
  }
  await recordAuditLog({
    actorUserId: params.reporterUserId,
    actorRole: existing.reporterRole,
    actionType: "SAFETY_REPORT_WITHDRAWN",
    targetResource: "SafetyReports",
    targetId: String(existing._id),
    correlationId: params.correlationId,
    result: "success",
  });
  return sanitizeReportForReporter(updated as unknown as Record<string, unknown>);
}

export async function createSupportTicket(params: {
  actorUserId: string;
  actorRole: "passenger" | "driver";
  rideId?: string | null;
  category: "fare_question" | "app_connectivity" | "accessibility" | "account_help" | "other";
  subject: string;
  message: string;
  idempotencyKey?: string;
  correlationId?: string;
  nowUtc?: Date;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  const idem = await checkSafetyIdempotency({
    actorUserId: params.actorUserId,
    operation: "create_support_ticket",
    idempotencyKey: params.idempotencyKey,
    payload: {
      rideId: params.rideId ?? null,
      category: params.category,
      subject: params.subject,
      message: params.message,
    },
  });
  if (idem.hit) {
    return { replayed: true, statusCode: idem.statusCode, ...idem.body };
  }

  let rideObjectId: mongoose.Types.ObjectId | null = null;
  if (params.rideId) {
    if (!mongoose.Types.ObjectId.isValid(params.rideId)) {
      throw new AppError("Invalid ride ID.", 400, "INVALID_ID");
    }
    const ride = await RideModel.findById(params.rideId).select("_id driverUserId dataMode").lean();
    if (ride && (params.actorRole==="driver" ? String(ride.driverUserId)!==params.actorUserId :
        !await RideParticipantModel.exists({rideId:ride._id,passengerUserId:params.actorUserId}))) {
      throw new AppError("Ride not found.",404,"RIDE_NOT_FOUND");
    }
    if (!ride || ride.dataMode !== "SIMULATED") {
      throw new AppError("Ride not found.", 404, "RIDE_NOT_FOUND");
    }
    rideObjectId = ride._id;
  }

  const subject = sanitizePlainText(params.subject).slice(0, 140);
  const messagePlainText = sanitizePlainText(params.message).slice(0, 1500);
  if (subject.length < 4 || messagePlainText.length < 8) {
    throw new AppError(
      "Support ticket needs a concise subject and message (min 8 chars).",
      400,
      "INVALID_TICKET_CONTENT"
    );
  }

  const ticketCode = `SUP-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
  const created = await SupportTicketModel.create({
    ticketCode,
    dataMode: "SIMULATED",
    ownerUserId: params.actorUserId,
    ownerRole: params.actorRole,
    rideId: rideObjectId,
    category: params.category,
    subject,
    messagePlainText,
    status: "submitted",
    retentionExpiresAtUtc: new Date(nowUtc.getTime() + 180 * 86_400_000),
    version: 1,
  });

  await recordAuditLog({
    actorUserId: params.actorUserId,
    actorRole: params.actorRole,
    actionType: "SUPPORT_TICKET_CREATED",
    targetResource: "SupportTickets",
    targetId: String(created._id),
    safeMetadata: { ticketCode, category: params.category },
    correlationId: params.correlationId,
    result: "success",
  });

  const body = {
    ticket: sanitizeTicket(created.toObject() as unknown as Record<string, unknown>),
  };
  await saveSafetyIdempotency({
    actorUserId: params.actorUserId,
    operation: "create_support_ticket",
    idempotencyKey: params.idempotencyKey,
    requestHash: idem.requestHash,
    statusCode: 201,
    body,
  });
  return { replayed: false, statusCode: 201, ...body };
}

export async function listMySupportTickets(ownerUserId: string) {
  const rows = await SupportTicketModel.find({ ownerUserId })
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();
  return rows.map((t) => sanitizeTicket(t as unknown as Record<string, unknown>));
}

export async function listAdminReports(params: {
  status?: SafetyReportStatus;
  escalated?: boolean;
}) {
  const filter: Record<string, unknown> = {};
  if (params.status) filter.status = params.status;
  if (params.escalated !== undefined) filter.escalated = params.escalated;
  const rows = await SafetyReportModel.find(filter)
    .sort({ escalated: -1, createdAt: -1 })
    .limit(100)
    .lean();
  return rows.map((r) => sanitizeReportForAdmin(r as unknown as Record<string, unknown>));
}

export async function getAdminReportDetail(params: {
  adminUserId: string;
  reportId: string;
  correlationId?: string;
}) {
  if (!mongoose.Types.ObjectId.isValid(params.reportId)) {
    throw new AppError("Invalid report ID.", 400, "INVALID_ID");
  }
  const row = await SafetyReportModel.findById(params.reportId).lean();
  if (!row) {
    throw new AppError("Safety report not found.", 404, "REPORT_NOT_FOUND");
  }
  await recordAuditLog({
    actorUserId: params.adminUserId,
    actorRole: "admin",
    actionType: "ADMIN_SAFETY_REPORT_VIEWED",
    targetResource: "SafetyReports",
    targetId: String(row._id),
    safeMetadata: { reportCode: row.reportCode, status: row.status },
    correlationId: params.correlationId,
    result: "success",
  });
  return sanitizeReportForAdmin(row as unknown as Record<string, unknown>);
}

export async function transitionReportStatus(params: {
  adminUserId: string;
  reportId: string;
  toStatus: SafetyReportStatus;
  reason: string;
  publicReply?: string;
  expectedVersion: number;
  correlationId?: string;
  nowUtc?: Date;
}) {
  if (!mongoose.Types.ObjectId.isValid(params.reportId)) {
    throw new AppError("Invalid report ID.", 400, "INVALID_ID");
  }
  const cleanReason = sanitizePlainText(params.reason).slice(0, 240);
  if (cleanReason.length < 4) {
    throw new AppError("Moderation reason must be at least 4 characters.", 400, "INVALID_REASON");
  }

  const existing = await SafetyReportModel.findById(params.reportId).lean();
  if (!existing) {
    throw new AppError("Safety report not found.", 404, "REPORT_NOT_FOUND");
  }
  if (!ALLOWED_REPORT_TRANSITIONS[existing.status].includes(params.toStatus)) {
    throw new AppError(
      `Invalid status transition from ${existing.status} to ${params.toStatus}.`,
      409,
      "INVALID_REPORT_TRANSITION"
    );
  }

  const nowUtc = params.nowUtc ?? new Date();
  const $push: Record<string, unknown> = {
    statusHistory: {
      fromStatus: existing.status,
      toStatus: params.toStatus,
      actorRole: "admin",
      reason: cleanReason,
      atUtc: nowUtc,
    },
  };
  if (params.publicReply && sanitizePlainText(params.publicReply).length > 0) {
    $push.publicResponses = {
      authorRole: "admin",
      message: sanitizePlainText(params.publicReply).slice(0, 600),
      createdAtUtc: nowUtc,
    };
  }

  const updated = await SafetyReportModel.findOneAndUpdate(
    { _id: existing._id, version: params.expectedVersion },
    {
      $set: {
        status: params.toStatus,
        assignedAdminId: params.adminUserId,
      },
      $push,
      $inc: { version: 1 },
    },
    { new: true }
  ).lean();

  if (!updated) {
    throw new AppError(
      "Moderation version conflict. Refresh and retry.",
      409,
      "REPORT_VERSION_CONFLICT"
    );
  }

  // Notify ONLY the reporter via safe status hint — never auto-notify counterparty users!
  emitToUser(String(existing.reporterUserId), "safety.report.updated", {
    reportId: String(existing._id),
    reportCode: existing.reportCode,
    status: updated.status,
    atUtc: nowUtc.toISOString(),
  });

  await recordAuditLog({
    actorUserId: params.adminUserId,
    actorRole: "admin",
    actionType: "ADMIN_SAFETY_REPORT_TRANSITIONED",
    targetResource: "SafetyReports",
    targetId: String(existing._id),
    safeMetadata: {
      reportCode: existing.reportCode,
      fromStatus: existing.status,
      toStatus: params.toStatus,
      reasonProvided: true,
    },
    correlationId: params.correlationId,
    result: "success",
  });

  return sanitizeReportForAdmin(updated as unknown as Record<string, unknown>);
}

export async function addReportInternalNote(params: {
  adminUserId: string;
  reportId: string;
  note: string;
  expectedVersion: number;
  correlationId?: string;
  nowUtc?: Date;
}) {
  if (!mongoose.Types.ObjectId.isValid(params.reportId)) {
    throw new AppError("Invalid report ID.", 400, "INVALID_ID");
  }
  const cleanNote = sanitizePlainText(params.note).slice(0, 600);
  if (cleanNote.length < 3) {
    throw new AppError("Internal moderation note is too short.", 400, "INVALID_NOTE");
  }
  const nowUtc = params.nowUtc ?? new Date();
  const updated = await SafetyReportModel.findOneAndUpdate(
    { _id: params.reportId, version: params.expectedVersion },
    {
      $push: {
        internalNotes: {
          authorAdminId: params.adminUserId,
          note: cleanNote,
          createdAtUtc: nowUtc,
        },
      },
      $inc: { version: 1 },
    },
    { new: true }
  ).lean();
  if (!updated) {
    throw new AppError("Version conflict adding internal note.", 409, "REPORT_VERSION_CONFLICT");
  }
  await recordAuditLog({
    actorUserId: params.adminUserId,
    actorRole: "admin",
    actionType: "ADMIN_SAFETY_INTERNAL_NOTE_ADDED",
    targetResource: "SafetyReports",
    targetId: String(updated._id),
    safeMetadata: { reportCode: updated.reportCode },
    correlationId: params.correlationId,
    result: "success",
  });
  return sanitizeReportForAdmin(updated as unknown as Record<string, unknown>);
}

export async function getOperatorFleetSafetyReadiness(operatorId: string) {
  if (!mongoose.Types.ObjectId.isValid(operatorId)) {
    throw new AppError("Invalid operator ID.", 400, "INVALID_ID");
  }
  const op = await MobilityOperatorModel.findById(operatorId)
    .select("organizationName verificationStatus operationalStatus")
    .lean();
  if (!op) {
    throw new AppError("Operator not found.", 404, "OPERATOR_NOT_FOUND");
  }

  const [totalLinkedDrivers, approvedDriverCount, gate, totalReports, openCount] = await Promise.all([
    DriverProfileModel.countDocuments({operatorId}),
    DriverProfileModel.countDocuments({operatorId, verificationStatus:"approved"}),
    evaluateExternalSafetyGate(),
    SafetyReportModel.countDocuments({operatorId, dataMode:"SIMULATED"}),
    SafetyReportModel.countDocuments({operatorId, dataMode:"SIMULATED", status:{$nin:["closed","resolved","withdrawn"]}})
  ]);
  const kThreshold = 5;
  const meetsKAnonymity = totalLinkedDrivers >= kThreshold && totalReports >= kThreshold &&
    [openCount,totalReports-openCount].every(n=>n===0 || n>=kThreshold);
  return {
    operatorId: String(op._id),
    organizationName: op.organizationName,
    effectiveMode: gate.effectiveMode,
    approvedDriverCount,
    totalLinkedDrivers,
    privacyThresholdK: kThreshold,
    reportMetricsSuppressed: !meetsKAnonymity,
    suppressionReason: !meetsKAnonymity
      ? `Aggregate incident counts are suppressed unless cohort size meets k >= ${kThreshold} to prevent small-group driver/reporter re-identification.`
      : null,
    aggregateReportSummary: meetsKAnonymity
      ? {
          totalReports,
          openCount,
        }
      : null,
    externalSafetyGate: {
      externalDeliveryAllowed: gate.externalDeliveryAllowed,
      publicShareAllowed: gate.publicShareAllowed,
    },
    notice:
      "Operators receive privacy-safe aggregate readiness indicators only. Reporter narratives, private internal moderation notes, and passenger contact records are strictly excluded.",
  };
}
