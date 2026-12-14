import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { sanitizePlainText } from "../../middleware/sanitize.js";
import * as poolingService from "./poolingCoordination.service.js";

const createIntentSchema = z
  .object({
    pickupStationCode: z.string().trim().min(2).max(24).transform(sanitizePlainText),
    pickupZoneCode: z.string().trim().min(2).max(40).transform(sanitizePlainText),
    destinationLat: z.number().min(-90).max(90),
    destinationLng: z.number().min(-180).max(180),
    destinationDisplayArea: z
      .string()
      .trim()
      .min(2)
      .max(120)
      .transform(sanitizePlainText),
    partySize: z.number().int().min(1).max(4),
    requestedDepartureUtc: z.string().datetime(),
    departureFlexMinutes: z.number().int().min(5).max(30).default(10),
    maxExtraDetourMinutes: z.number().int().min(0).max(30).default(10),
    maxExtraDetourMeters: z.number().int().min(0).max(6000).default(2500),
    sharingOptIn: z.boolean(),
    preferredVehicleCategory: z
      .enum(["auto_rickshaw", "electric_auto", "shared_shuttle"])
      .nullable()
      .optional(),
    accessibilityRequired: z.boolean().optional(),
    idempotencyKey: z.string().trim().min(4).max(96).optional(),
  })
  .strict();

const updateIntentSchema = z
  .object({
    destinationDisplayArea: z
      .string()
      .trim()
      .min(2)
      .max(120)
      .transform(sanitizePlainText)
      .optional(),
    partySize: z.number().int().min(1).max(4).optional(),
    requestedDepartureUtc: z.string().datetime().optional(),
    departureFlexMinutes: z.number().int().min(5).max(30).optional(),
    maxExtraDetourMinutes: z.number().int().min(0).max(30).optional(),
    maxExtraDetourMeters: z.number().int().min(0).max(6000).optional(),
    sharingOptIn: z.boolean().optional(),
  })
  .strict();

const reasonSchema = z
  .object({
    reason: z.string().trim().min(3).max(200).transform(sanitizePlainText).optional(),
  })
  .strict();

const matchRequestSchema = z
  .object({
    idempotencyKey: z.string().trim().min(4).max(96).optional(),
  })
  .strict();

const acceptProposalSchema = z
  .object({
    quoteVersion: z.number().int().min(1),
    idempotencyKey: z.string().trim().min(4).max(96).optional(),
  })
  .strict();

const updateAdminPolicySchema = z
  .object({
    allowRealOperationalPooling: z.boolean().optional(),
    regulatoryApprovalVerified: z.boolean().optional(),
    minCompatibilityScore: z.number().min(0).max(100).optional(),
    maxGroupParties: z.number().int().min(2).max(4).optional(),
    simulatedPoolSeatsPerZoneWindow: z.number().int().min(1).max(100).optional(),
    baseFarePaise: z.number().int().min(0).max(100000).optional(),
    perKmRatePaise: z.number().int().min(0).max(50000).optional(),
    attributionMethod: z
      .enum(["segment_seat_proportional", "equal_party_split"])
      .optional(),
    reason: z.string().trim().min(5).max(300).transform(sanitizePlainText),
  })
  .strict();

export async function createIntent(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = createIntentSchema.parse(req.body);
    const idempotencyKey =
      input.idempotencyKey ?? req.header("idempotency-key")?.trim() ?? undefined;
    const result = await poolingService.createPoolingIntent(
      req.authUser!._id,
      { ...input, idempotencyKey },
      req.correlationId
    );
    res.status(result.idempotentReplay ? 200 : 201).json(result);
  } catch (error) {
    next(error);
  }
}

export async function listMyIntents(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await poolingService.listMyPoolingIntents(req.authUser!._id);
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

export async function getIntentById(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await poolingService.listMyPoolingIntents(req.authUser!._id);
    const intent = result.intents.find(
      (i) => String(i._id) === String(req.params.id)
    );
    if (!intent) {
      res.status(404).json({
        message: "Pooling intent not found.",
        code: "INTENT_NOT_FOUND",
      });
      return;
    }
    res.status(200).json({ intent, gate: result.gate });
  } catch (error) {
    next(error);
  }
}

export async function patchIntent(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = updateIntentSchema.parse(req.body);
    const intent = await poolingService.updatePoolingIntent(
      req.authUser!._id,
      String(req.params.id),
      input,
      req.correlationId
    );
    res.status(200).json({ intent });
  } catch (error) {
    next(error);
  }
}

export async function cancelIntent(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { reason } = reasonSchema.parse(req.body ?? {});
    const intent = await poolingService.cancelPoolingIntent(
      req.authUser!._id,
      String(req.params.id),
      reason,
      req.correlationId
    );
    res.status(200).json({ intent });
  } catch (error) {
    next(error);
  }
}

export async function generateMatches(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const body = matchRequestSchema.parse(req.body ?? {});
    const idempotencyKey =
      body.idempotencyKey ?? req.header("idempotency-key")?.trim() ?? undefined;
    const result = await poolingService.findAndProposeMatchesForIntent(
      req.authUser!._id,
      String(req.params.id),
      { idempotencyKey },
      req.correlationId
    );
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

export async function listMyProposals(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const proposals = await poolingService.listMyProposals(req.authUser!._id);
    res.status(200).json({ proposals });
  } catch (error) {
    next(error);
  }
}

export async function getProposal(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const proposal = await poolingService.getProposalByIdForParticipant(
      req.authUser!._id,
      String(req.params.id)
    );
    res.status(200).json({ proposal });
  } catch (error) {
    next(error);
  }
}

export async function acceptProposal(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = acceptProposalSchema.parse(req.body);
    const idempotencyKey =
      input.idempotencyKey ?? req.header("idempotency-key")?.trim() ?? undefined;
    const result = await poolingService.acceptPoolingProposal(
      req.authUser!._id,
      String(req.params.id),
      { quoteVersion: input.quoteVersion, idempotencyKey },
      req.correlationId
    );
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

export async function declineProposal(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { reason } = reasonSchema.parse(req.body ?? {});
    const proposal = await poolingService.declineOrCancelProposal(
      req.authUser!._id,
      String(req.params.id),
      "decline",
      reason,
      req.correlationId
    );
    res.status(200).json({ proposal });
  } catch (error) {
    next(error);
  }
}

export async function cancelProposal(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { reason } = reasonSchema.parse(req.body ?? {});
    const proposal = await poolingService.declineOrCancelProposal(
      req.authUser!._id,
      String(req.params.id),
      "cancel",
      reason,
      req.correlationId
    );
    res.status(200).json({ proposal });
  } catch (error) {
    next(error);
  }
}

export async function getActivePolicySummary(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const summary = await poolingService.getActivePublicPoolingPolicySummary();
    res.status(200).json(summary);
  } catch (error) {
    next(error);
  }
}

export async function getPhase8Contract(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const contract = await poolingService.getPhase8HandoffContract();
    res.status(200).json(contract);
  } catch (error) {
    next(error);
  }
}

export async function getDriverPoolingContext(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const context = await poolingService.getDriverPoolingPlanningContext(
      req.authUser!._id
    );
    res.status(200).json(context);
  } catch (error) {
    next(error);
  }
}

export async function getOperatorPoolingOverview(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const overview = await poolingService.getOperatorPoolingOverview(
      String(req.params.id)
    );
    res.status(200).json(overview);
  } catch (error) {
    next(error);
  }
}

export async function getAdminPoolingDiagnostics(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const diagnostics = await poolingService.getAdminPoolingDiagnostics();
    res.status(200).json(diagnostics);
  } catch (error) {
    next(error);
  }
}

export async function updateAdminPoolingPolicy(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = updateAdminPolicySchema.parse(req.body);
    const result = await poolingService.updateAdminPoolingPolicy(
      req.authUser!._id,
      input,
      req.correlationId
    );
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

export async function reconcileAdminPooling(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const reconciled = await poolingService.expireStalePoolingStates();
    res.status(200).json({ reconciled });
  } catch (error) {
    next(error);
  }
}
