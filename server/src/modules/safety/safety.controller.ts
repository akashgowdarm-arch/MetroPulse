import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { sanitizePlainText } from "../../middleware/sanitize.js";
import * as safetyAssistance from "./safetyAssistance.service.js";
import * as safetyContacts from "./safetyContacts.service.js";
import { getPhase13HandoffContract } from "./safetyPolicy.service.js";
import * as safetyReconcile from "./safetyReconciliation.service.js";
import * as safetyReports from "./safetyReports.service.js";
import * as tripShare from "./tripShare.service.js";

function corrId(req: Request): string | undefined {
  return (req as Request & { correlationId?: string }).correlationId;
}

const updatePreferencesSchema = z
  .object({
    lowDataModePreferred: z.boolean().optional(),
    defaultShareScope: z
      .enum(["status_only", "status_with_masked_vehicle"])
      .optional(),
    safetyAlertsOptIn: z.boolean().optional(),
    acknowledgeShareNotice: z.boolean().optional(),
  })
  .strict();

const addContactSchema = z
  .object({
    nickname: z.string().trim().min(2).max(60).transform(sanitizePlainText),
    relationshipLabel: z
      .string()
      .trim()
      .max(40)
      .transform(sanitizePlainText)
      .optional(),
    channelType: z.enum(["phone", "email"]),
    contactValue: z.string().trim().min(5).max(160),
    ownerConsentToShare: z.boolean(),
  })
  .strict();

const updateContactSchema = z
  .object({
    nickname: z.string().trim().min(2).max(60).transform(sanitizePlainText).optional(),
    relationshipLabel: z
      .string()
      .trim()
      .max(40)
      .transform(sanitizePlainText)
      .nullable()
      .optional(),
    ownerConsentToShare: z.boolean().optional(),
    expectedVersion: z.coerce.number().int().min(1).max(1000).optional(),
  })
  .strict();

const createShareSchema = z
  .object({
    trustedContactId: z.string().trim().min(8).max(64).nullable().optional(),
    scopes: z
      .array(z.enum(["status_only", "masked_vehicle", "pickup_station_label"]))
      .min(1)
      .max(3)
      .optional(),
    ttlMinutes: z.coerce.number().int().min(1).max(1440).optional(),
    consentGranted: z.boolean(),
    idempotencyKey: z.string().trim().min(4).max(100).optional(),
  })
  .strict();

const revokeShareSchema = z
  .object({
    reason: z.string().trim().min(2).max(180).transform(sanitizePlainText).optional(),
  })
  .strict();

const exchangeShareSchema = z
  .object({
    token: z.string().trim().min(1).max(256),
  })
  .strict();

const assistanceTriggerSchema = z
  .object({
    rideId: z.string().trim().min(8).max(64).nullable().optional(),
    category: z.enum([
      "emergency_guidance",
      "pickup_concern",
      "unsafe_behavior",
      "medical_urgent",
      "other",
    ]),
    locationConsentGranted: z.boolean(),
    coarseStationCode: z.string().trim().min(2).max(24).nullable().optional(),
    note: z.string().trim().max(280).transform(sanitizePlainText).nullable().optional(),
    trustedContactIds: z.array(z.string().trim().min(8).max(64)).max(5).optional(),
    idempotencyKey: z.string().trim().min(4).max(100).optional(),
  })
  .strict();

const resolveAssistanceSchema = z
  .object({
    resolutionNote: z
      .string()
      .trim()
      .min(2)
      .max(240)
      .transform(sanitizePlainText)
      .optional(),
  })
  .strict();

const createReportSchema = z
  .object({
    rideId: z.string().trim().min(8).max(64).nullable().optional(),
    category: z.enum([
      "vehicle_mismatch",
      "harassment",
      "unsafe_pickup",
      "inappropriate_messages",
      "accessibility_concern",
      "service_issue",
      "other",
    ]),
    summaryTitle: z.string().trim().min(4).max(140).transform(sanitizePlainText),
    description: z.string().trim().min(10).max(1500).transform(sanitizePlainText),
    idempotencyKey: z.string().trim().min(4).max(100).optional(),
  })
  .strict();

const replyReportSchema = z
  .object({
    message: z.string().trim().min(2).max(600).transform(sanitizePlainText),
  })
  .strict();

const withdrawReportSchema = z
  .object({
    reason: z.string().trim().min(2).max(240).transform(sanitizePlainText).optional(),
  })
  .strict();

const createTicketSchema = z
  .object({
    rideId: z.string().trim().min(8).max(64).nullable().optional(),
    category: z.enum([
      "fare_question",
      "app_connectivity",
      "accessibility",
      "account_help",
      "other",
    ]),
    subject: z.string().trim().min(4).max(140).transform(sanitizePlainText),
    message: z.string().trim().min(8).max(1500).transform(sanitizePlainText),
    idempotencyKey: z.string().trim().min(4).max(100).optional(),
  })
  .strict();

const adminTransitionReportSchema = z
  .object({
    toStatus: z.enum([
      "submitted",
      "under_review",
      "awaiting_information",
      "resolved",
      "closed",
      "withdrawn",
    ]),
    reason: z.string().trim().min(4).max(240).transform(sanitizePlainText),
    publicReply: z.string().trim().max(600).transform(sanitizePlainText).optional(),
    expectedVersion: z.coerce.number().int().min(1).max(1000),
  })
  .strict();

const adminInternalNoteSchema = z
  .object({
    note: z.string().trim().min(3).max(600).transform(sanitizePlainText),
    expectedVersion: z.coerce.number().int().min(1).max(1000),
  })
  .strict();

const adminReconcileSchema = z
  .object({
    dryRun: z.boolean().default(true),
  })
  .strict();

export async function getCapabilities(_req: Request, res: Response, next: NextFunction) {
  try {
    const data = await safetyAssistance.getPublicSafetyCapabilities();
    res.status(200).json(data);
  } catch (err) {
    next(err);
  }
}

export async function getPhase13Contract(_req: Request, res: Response, next: NextFunction) {
  try {
    const contract = await getPhase13HandoffContract();
    res.status(200).json(contract);
  } catch (err) {
    next(err);
  }
}

export async function getMyPreferences(req: Request, res: Response, next: NextFunction) {
  try {
    const prefs = await safetyContacts.getOrCreateSafetyPreferences(String(req.authUser!._id));
    res.status(200).json({ preferences: prefs });
  } catch (err) {
    next(err);
  }
}

export async function patchMyPreferences(req: Request, res: Response, next: NextFunction) {
  try {
    const input = updatePreferencesSchema.parse(req.body);
    const preferences = await safetyContacts.updateSafetyPreferences(
      String(req.authUser!._id),
      req.authUser!.role,
      input
    );
    res.status(200).json({ preferences });
  } catch (err) {
    next(err);
  }
}

export async function listMyContacts(req: Request, res: Response, next: NextFunction) {
  try {
    const contacts = await safetyContacts.listMyTrustedContacts(String(req.authUser!._id));
    res.status(200).json({ contacts });
  } catch (err) {
    next(err);
  }
}

export async function createMyContact(req: Request, res: Response, next: NextFunction) {
  try {
    const input = addContactSchema.parse(req.body);
    const role = req.authUser!.role === "driver" ? "driver" : "passenger";
    const contact = await safetyContacts.createTrustedContact(String(req.authUser!._id), role, input);
    res.status(201).json({ contact });
  } catch (err) {
    next(err);
  }
}

export async function patchMyContact(req: Request, res: Response, next: NextFunction) {
  try {
    const input = updateContactSchema.parse(req.body);
    const role = req.authUser!.role === "driver" ? "driver" : "passenger";
    const contact = await safetyContacts.updateTrustedContact(
      String(req.authUser!._id),
      role,
      String(req.params.id),
      input
    );
    res.status(200).json({ contact });
  } catch (err) {
    next(err);
  }
}

export async function removeMyContact(req: Request, res: Response, next: NextFunction) {
  try {
    const role = req.authUser!.role === "driver" ? "driver" : "passenger";
    const result = await safetyContacts.removeTrustedContact(
      String(req.authUser!._id),
      role,
      String(req.params.id)
    );
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function createRideShare(req: Request, res: Response, next: NextFunction) {
  try {
    const input = createShareSchema.parse(req.body);
    const actorRole = req.authUser!.role === "driver" ? "driver" : "passenger";
    const result = await tripShare.createTripShareGrant({
      actorUserId: String(req.authUser!._id),
      actorRole,
      rideId: String(req.params.id),
      trustedContactId: input.trustedContactId ?? null,
      scopes: input.scopes,
      ttlMinutes: input.ttlMinutes,
      consentGranted: input.consentGranted,
      idempotencyKey: input.idempotencyKey,
      correlationId: corrId(req),
    });
    res.status(result.statusCode).json(result);
  } catch (err) {
    next(err);
  }
}

export async function listRideShares(req: Request, res: Response, next: NextFunction) {
  try {
    const actorRole = req.authUser!.role === "driver" ? "driver" : "passenger";
    const shares = await tripShare.listMySharesForRide({
      actorUserId: String(req.authUser!._id),
      actorRole,
      rideId: String(req.params.id),
    });
    res.status(200).json({ shares });
  } catch (err) {
    next(err);
  }
}

export async function revokeShare(req: Request, res: Response, next: NextFunction) {
  try {
    const input = revokeShareSchema.parse(req.body ?? {});
    const grant = await tripShare.revokeTripShareGrant({
      actorUserId: String(req.authUser!._id),
      actorRole: req.authUser!.role,
      grantId: String(req.params.id),
      reason: input.reason,
      correlationId: corrId(req),
    });
    res.status(200).json({ grant });
  } catch (err) {
    next(err);
  }
}

export async function exchangeShare(req: Request, res: Response, next: NextFunction) {
  try {
    const input = exchangeShareSchema.parse(req.body);
    const data = await tripShare.exchangeShareToken({ rawToken: input.token });
    res.status(200).json(data);
  } catch (err) {
    next(err);
  }
}

export async function postAssistance(req: Request, res: Response, next: NextFunction) {
  try {
    const input = assistanceTriggerSchema.parse(req.body);
    const actorRole = req.authUser!.role === "driver" ? "driver" : "passenger";
    const result = await safetyAssistance.triggerSafetyAssistance({
      actorUserId: String(req.authUser!._id),
      actorRole,
      rideId: input.rideId ?? null,
      category: input.category,
      locationConsentGranted: input.locationConsentGranted,
      coarseStationCode: input.coarseStationCode ?? null,
      note: input.note ?? null,
      trustedContactIds: input.trustedContactIds,
      idempotencyKey: input.idempotencyKey,
      correlationId: corrId(req),
    });
    res.status(result.statusCode).json(result);
  } catch (err) {
    next(err);
  }
}

export async function listMyAssistance(req: Request, res: Response, next: NextFunction) {
  try {
    const events = await safetyAssistance.listMyAssistanceEvents(String(req.authUser!._id));
    res.status(200).json({ events });
  } catch (err) {
    next(err);
  }
}

export async function resolveAssistance(req: Request, res: Response, next: NextFunction) {
  try {
    const input = resolveAssistanceSchema.parse(req.body ?? {});
    const event = await safetyAssistance.resolveSafetyAssistanceEvent({
      actorUserId: String(req.authUser!._id),
      actorRole: req.authUser!.role,
      eventId: String(req.params.id),
      resolutionNote: input.resolutionNote,
      correlationId: corrId(req),
    });
    res.status(200).json({ assistanceEvent: event });
  } catch (err) {
    next(err);
  }
}

export async function postReport(req: Request, res: Response, next: NextFunction) {
  try {
    const input = createReportSchema.parse(req.body);
    const actorRole = req.authUser!.role === "driver" ? "driver" : "passenger";
    const result = await safetyReports.createSafetyReport({
      actorUserId: String(req.authUser!._id),
      actorRole,
      rideId: input.rideId ?? null,
      category: input.category,
      summaryTitle: input.summaryTitle,
      description: input.description,
      idempotencyKey: input.idempotencyKey,
      correlationId: corrId(req),
    });
    res.status(result.statusCode).json(result);
  } catch (err) {
    next(err);
  }
}

export async function listMyReports(req: Request, res: Response, next: NextFunction) {
  try {
    const reports = await safetyReports.listMyReports(String(req.authUser!._id));
    res.status(200).json({ reports });
  } catch (err) {
    next(err);
  }
}

export async function getMyReport(req: Request, res: Response, next: NextFunction) {
  try {
    const report = await safetyReports.getMyReportById(
      String(req.authUser!._id),
      String(req.params.id)
    );
    res.status(200).json({ report });
  } catch (err) {
    next(err);
  }
}

export async function replyReport(req: Request, res: Response, next: NextFunction) {
  try {
    const input = replyReportSchema.parse(req.body);
    const report = await safetyReports.replyToMyReport({
      reporterUserId: String(req.authUser!._id),
      reportId: String(req.params.id),
      message: input.message,
    });
    res.status(200).json({ report });
  } catch (err) {
    next(err);
  }
}

export async function withdrawReport(req: Request, res: Response, next: NextFunction) {
  try {
    const input = withdrawReportSchema.parse(req.body ?? {});
    const report = await safetyReports.withdrawMyReport({
      reporterUserId: String(req.authUser!._id),
      reportId: String(req.params.id),
      reason: input.reason,
      correlationId: corrId(req),
    });
    res.status(200).json({ report });
  } catch (err) {
    next(err);
  }
}

export async function postTicket(req: Request, res: Response, next: NextFunction) {
  try {
    const input = createTicketSchema.parse(req.body);
    const actorRole = req.authUser!.role === "driver" ? "driver" : "passenger";
    const result = await safetyReports.createSupportTicket({
      actorUserId: String(req.authUser!._id),
      actorRole,
      rideId: input.rideId ?? null,
      category: input.category,
      subject: input.subject,
      message: input.message,
      idempotencyKey: input.idempotencyKey,
      correlationId: corrId(req),
    });
    res.status(result.statusCode).json(result);
  } catch (err) {
    next(err);
  }
}

export async function listMyTickets(req: Request, res: Response, next: NextFunction) {
  try {
    const tickets = await safetyReports.listMySupportTickets(String(req.authUser!._id));
    res.status(200).json({ tickets });
  } catch (err) {
    next(err);
  }
}

export async function getOperatorSafetyReadiness(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const data = await safetyReports.getOperatorFleetSafetyReadiness(String(req.params.id));
    res.status(200).json(data);
  } catch (err) {
    next(err);
  }
}

export async function adminListReports(req: Request, res: Response, next: NextFunction) {
  try {
    const status =
      typeof req.query.status === "string" && req.query.status
        ? (req.query.status as Parameters<typeof safetyReports.listAdminReports>[0]["status"])
        : undefined;
    const escalated =
      req.query.escalated === "true"
        ? true
        : req.query.escalated === "false"
          ? false
          : undefined;
    const reports = await safetyReports.listAdminReports({ status, escalated });
    res.status(200).json({ reports });
  } catch (err) {
    next(err);
  }
}

export async function adminGetReportDetail(req: Request, res: Response, next: NextFunction) {
  try {
    const report = await safetyReports.getAdminReportDetail({
      adminUserId: String(req.authUser!._id),
      reportId: String(req.params.id),
      correlationId: corrId(req),
    });
    res.status(200).json({ report });
  } catch (err) {
    next(err);
  }
}

export async function adminTransitionReport(req: Request, res: Response, next: NextFunction) {
  try {
    const input = adminTransitionReportSchema.parse(req.body);
    const report = await safetyReports.transitionReportStatus({
      adminUserId: String(req.authUser!._id),
      reportId: String(req.params.id),
      toStatus: input.toStatus,
      reason: input.reason,
      publicReply: input.publicReply,
      expectedVersion: input.expectedVersion,
      correlationId: corrId(req),
    });
    res.status(200).json({ report });
  } catch (err) {
    next(err);
  }
}

export async function adminAddInternalNote(req: Request, res: Response, next: NextFunction) {
  try {
    const input = adminInternalNoteSchema.parse(req.body);
    const report = await safetyReports.addReportInternalNote({
      adminUserId: String(req.authUser!._id),
      reportId: String(req.params.id),
      note: input.note,
      expectedVersion: input.expectedVersion,
      correlationId: corrId(req),
    });
    res.status(200).json({ report });
  } catch (err) {
    next(err);
  }
}

export async function adminReadiness(_req: Request, res: Response, next: NextFunction) {
  try {
    const readiness = await safetyReconcile.getAdminSafetyReadiness();
    res.status(200).json(readiness);
  } catch (err) {
    next(err);
  }
}

export async function adminReconcile(req: Request, res: Response, next: NextFunction) {
  try {
    const input = adminReconcileSchema.parse(req.body ?? {});
    const summary = await safetyReconcile.runSafetyReconciliationSweep({
      dryRun: input.dryRun,
      actorUserId: String(req.authUser!._id),
      correlationId: corrId(req),
    });
    res.status(200).json(summary);
  } catch (err) {
    next(err);
  }
}
