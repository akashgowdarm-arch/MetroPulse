import crypto from "node:crypto";
import mongoose from "mongoose";
import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import { CommuteOccurrenceModel } from "../../models/CommuteOccurrence.model.js";
import { DisruptionDeliveryModel } from "../../models/DisruptionDelivery.model.js";
import { DisruptionJobLeaseModel } from "../../models/DisruptionJobLease.model.js";
import { DriverOfferModel } from "../../models/DriverOffer.model.js";
import { PoolingCapacityHoldModel } from "../../models/PoolingCapacityHold.model.js";
import { PoolingCapacityPoolModel } from "../../models/PoolingCapacityPool.model.js";
import { PoolingIntentModel } from "../../models/PoolingIntent.model.js";
import { PoolingProposalModel } from "../../models/PoolingProposal.model.js";
import { PositioningCommitmentModel } from "../../models/PositioningCommitment.model.js";
import { RideModel } from "../../models/Ride.model.js";
import { RideParticipantModel } from "../../models/RideParticipant.model.js";
import { RideRequestModel } from "../../models/RideRequest.model.js";
import { ServiceDisruptionModel } from "../../models/ServiceDisruption.model.js";
import { createScopedNotification } from "../rides/rideHelpers.js";
import { emitToRole, emitToUser } from "../../sockets/index.js";
import {
  getPublishedEffectiveDisruptions,
  pollAuthorizedFeedSafely,
} from "./disruptionIngestion.service.js";

const WORKER_INSTANCE_ID = `disruption-worker-${process.pid}-${crypto.randomBytes(3).toString("hex")}`;

export async function getActiveDisruptionBlockingSets(params: {
  dataMode: "SIMULATED" | "REAL";
  corridorId?: string;
  atUtc?: Date;
}) {
  const published = await getPublishedEffectiveDisruptions({
    dataMode: params.dataMode,
    corridorId: params.corridorId ?? "purple-indiranagar-whitefield",
    atUtc: params.atUtc,
  });

  const closedStationCodes = new Set<string>();
  const restrictedZoneCodes = new Set<string>();
  const disruptionStationCodes = new Set<string>();
  const codeMap = new Map<string, string[]>();

  for (const d of published) {
    if (d.incidentType === "service_resumed") continue;
    for (const s of d.affectedStationCodes) {
      const upper = s.toUpperCase();
      disruptionStationCodes.add(upper);
      const list = codeMap.get(upper) ?? [];
      list.push(d.disruptionCode);
      codeMap.set(upper, list);
      if (d.incidentType === "station_closed") {
        closedStationCodes.add(upper);
      }
    }
    for (const z of d.restrictedPickupZoneCodes) {
      restrictedZoneCodes.add(z.toUpperCase());
    }
  }

  return {
    published,
    closedStationCodes,
    restrictedZoneCodes,
    disruptionStationCodes,
    codesByStation: codeMap,
  };
}

async function recordAndNotifyOnce(params: {
  disruptionId: mongoose.Types.ObjectId;
  disruptionVersion: number;
  dataMode: "SIMULATED" | "REAL";
  recipientUserId: mongoose.Types.ObjectId;
  recipientRole: string;
  targetType:
    | "pooling_intent"
    | "pooling_proposal"
    | "ride_request"
    | "ride"
    | "commute_occurrence"
    | "positioning_commitment";
  targetId: mongoose.Types.ObjectId;
  actionTaken: string;
  title: string;
  body: string;
  deepLink: string;
  rideId?: mongoose.Types.ObjectId | null;
  rideRequestId?: mongoose.Types.ObjectId | null;
  nowUtc: Date;
}): Promise<boolean> {
  const eventKey = `dsp:${params.disruptionId}:v${params.disruptionVersion}:${params.targetType}:${params.targetId}:${params.recipientUserId}`;
  const exists = await DisruptionDeliveryModel.exists({ eventKey });
  if (exists) return false;

  try {
    await DisruptionDeliveryModel.create({
      eventKey,
      disruptionId: params.disruptionId,
      disruptionVersion: params.disruptionVersion,
      dataMode: params.dataMode,
      recipientUserId: params.recipientUserId,
      recipientRole: params.recipientRole,
      targetType: params.targetType,
      targetId: params.targetId,
      status: "delivered",
      actionTaken: params.actionTaken,
      deliveredAtUtc: params.nowUtc,
    });
  } catch (err: unknown) {
    if ((err as { code?: number })?.code === 11000) return false;
    throw err;
  }

  await createScopedNotification({
    userId: params.recipientUserId,
    dataMode: params.dataMode,
    category: "disruption",
    eventKey,
    title: params.title,
    body: params.body,
    deepLink: params.deepLink,
    rideId: params.rideId ?? null,
    rideRequestId: params.rideRequestId ?? null,
    nowUtc: params.nowUtc,
  });

  emitToUser(String(params.recipientUserId), "disruption.journey.affected", {
    targetType: params.targetType,
    targetId: String(params.targetId),
    actionTaken: params.actionTaken,
    dataMode: params.dataMode,
    atUtc: params.nowUtc.toISOString(),
  });
  return true;
}

/**
 * Propagates published disruption impacts safely across Phases 6-9 in bounded batches.
 * Preserves Phase 8 boarded ride safety (informational alert only) and Phase 9 consent gates.
 */
export async function propagateDisruptionImpacts(
  nowUtc: Date = new Date(),
  batchLimit = env.DISRUPTIONS_WORKER_BATCH_SIZE
) {
  const summary = {
    positioningWarningsIssued: 0,
    poolingProposalsSuperseded: 0,
    rideOffersInvalidated: 0,
    rideAlertsIssued: 0,
    boardedRidesProtectedCount: 0,
    commuteOccurrencesFlagged: 0,
  };

  for (const mode of ["SIMULATED", "REAL"] as const) {
    const published = await getPublishedEffectiveDisruptions({
      dataMode: mode,
      atUtc: nowUtc,
      windowEndUtc: new Date(nowUtc.getTime() + 6 * 3600_000),
    });
    const blockingDisruptions = published.filter(
      (d) =>
        ["station_closed", "segment_closed", "partial_suspension", "entrance_restricted"].includes(
          d.incidentType
        ) &&
        d.effectiveStartUtc.getTime() <= nowUtc.getTime()
    );
    if (blockingDisruptions.length === 0) continue;

    const primaryDisruption = blockingDisruptions[0];
    const closedStations = new Set<string>();
    const restrictedZones = new Set<string>();
    const affectedStations = new Set<string>();

    for (const d of blockingDisruptions) {
      d.affectedStationCodes.forEach((s) => {
        affectedStations.add(s.toUpperCase());
        if (d.incidentType === "station_closed") closedStations.add(s.toUpperCase());
      });
      d.restrictedPickupZoneCodes.forEach((z) => restrictedZones.add(z.toUpperCase()));
    }

    const stationArr = Array.from(closedStations);
    const zoneArr = Array.from(restrictedZones);
    const affectedStationArr = Array.from(affectedStations);

    if (stationArr.length === 0 && zoneArr.length === 0 && affectedStationArr.length === 0) {
      continue;
    }

    // 1. Phase 6: Flag incompatible positioning commitments (warning only, driver may cancel penalty-free)
    const activeCommitments = await PositioningCommitmentModel.find({
      dataMode: mode,
      active: true,
      $or: [
        ...(stationArr.length ? [{ stationCode: { $in: stationArr } }] : []),
        ...(zoneArr.length ? [{ zoneCode: { $in: zoneArr } }] : []),
      ],
    })
      .limit(batchLimit)
      .lean();

    for (const comm of activeCommitments) {
      const notified = await recordAndNotifyOnce({
        disruptionId: primaryDisruption._id,
        disruptionVersion: primaryDisruption.version,
        dataMode: mode,
        recipientUserId: comm.userId,
        recipientRole: "driver",
        targetType: "positioning_commitment",
        targetId: comm._id,
        actionTaken: "advisory_warning_sent",
        title: `${mode} Disruption Advisory at ${comm.stationCode}`,
        body: `${primaryDisruption.title}: ${comm.zoneCode} may be restricted. You may cancel repositioning without penalty.`,
        deepLink: "/driver/positioning",
        nowUtc,
      });
      if (notified) summary.positioningWarningsIssued++;
    }

    // 2. Phase 7: Supersede pending_consent proposals on closed stations / restricted zones cleanly
    const impactedProposals = await PoolingProposalModel.find({
      dataMode: mode,
      active: true,
      state: "pending_consent",
      $or: [
        ...(stationArr.length ? [{ pickupStationCode: { $in: stationArr } }] : []),
        ...(zoneArr.length ? [{ pickupZoneCode: { $in: zoneArr } }] : []),
      ],
    }).limit(batchLimit);

    for (const prop of impactedProposals) {
      const flipped = await PoolingProposalModel.findOneAndUpdate(
        { _id: prop._id, active: true },
        {
          $set: {
            state: "superseded",
            active: false,
            closedReason: `Disruption ${primaryDisruption.disruptionCode} restricted ${prop.pickupZoneCode}; fresh alternative review required.`,
          },
        },
        { new: true }
      );
      if (!flipped) continue;

      const hold = await PoolingCapacityHoldModel.findOneAndUpdate(
        { proposalId: flipped._id, active: true },
        {
          $set: {
            status: "released",
            active: false,
            releasedAtUtc: nowUtc,
            releaseReason: `Released due to disruption ${primaryDisruption.disruptionCode}.`,
          },
          $inc: { version: 1 },
        },
        { new: true }
      );
      if (hold) {
        await PoolingCapacityPoolModel.findOneAndUpdate(
          {
            poolKey: hold.poolKey,
            dataMode: hold.dataMode,
            activeReservedSeats: { $gte: hold.seatsReserved },
          },
          {
            $inc: { activeReservedSeats: -hold.seatsReserved, version: 1 },
            $set: { updatedAtUtc: nowUtc },
          }
        );
      }

      await PoolingIntentModel.updateMany(
        { _id: { $in: flipped.participants.map((p) => p.intentId) }, state: "proposed" },
        { $set: { state: "open" } }
      );

      for (const p of flipped.participants) {
        emitToUser(String(p.passengerUserId), "pooling.proposal.updated", {
          proposalId: String(flipped._id),
          state: "superseded",
          reason: "disruption_re_review",
          atUtc: nowUtc.toISOString(),
        });
        await recordAndNotifyOnce({
          disruptionId: primaryDisruption._id,
          disruptionVersion: primaryDisruption.version,
          dataMode: mode,
          recipientUserId: p.passengerUserId,
          recipientRole: "passenger",
          targetType: "pooling_proposal",
          targetId: flipped._id,
          actionTaken: "proposal_superseded_hold_released",
          title: `Pooling Plan Requires Re-Review (${flipped.pickupStationCode})`,
          body: `${primaryDisruption.title}. Your pending proposal hold was released with zero charge; inspect alternatives before creating a new match.`,
          deepLink: "/passenger/rides",
          nowUtc,
        });
      }
      summary.poolingProposalsSuperseded++;
    }

    // 3. Phase 8: Expire pending DriverOffers on restricted zones/closed stations
    const pendingOffers = await DriverOfferModel.find({
      dataMode: mode,
      active: true,
      status: "pending",
      $or: [
        ...(stationArr.length ? [{ pickupStationCode: { $in: stationArr } }] : []),
        ...(zoneArr.length ? [{ pickupZoneCode: { $in: zoneArr } }] : []),
      ],
    }).limit(batchLimit);

    for (const offer of pendingOffers) {
      const updated = await DriverOfferModel.findOneAndUpdate(
        { _id: offer._id, active: true, status: "pending" },
        { $set: { status: "expired", active: false, respondedAtUtc: nowUtc } },
        { new: true }
      );
      if (updated) {
        summary.rideOffersInvalidated++;
        await RideRequestModel.updateOne(
          { _id: updated.rideRequestId, active: true },
          {
            $set: {
              status: "cancelled",
              active: false,
              closedReason: `Pickup obstructed by disruption ${primaryDisruption.disruptionCode}; passenger must choose an unaffected alternative.`,
            },
            $inc: { version: 1 },
          }
        );
        await recordAndNotifyOnce({
          disruptionId: primaryDisruption._id,
          disruptionVersion: primaryDisruption.version,
          dataMode: mode,
          recipientUserId: updated.driverUserId,
          recipientRole: "driver",
          targetType: "ride_request",
          targetId: updated.rideRequestId,
          actionTaken: "pending_offer_expired",
          title: `Offer Withdrawn (${updated.pickupZoneCode})`,
          body: `${primaryDisruption.title}: pending offer withdrawn before assignment.`,
          deepLink: "/driver/positioning",
          rideRequestId: updated.rideRequestId,
          nowUtc,
        });
      }
    }

    // 4. Phase 8 Active Rides: informational-only alert on boarded rides; advisory warning on unboarded rides
    const activeRides = await RideModel.find({
      dataMode: mode,
      active: true,
      pickupStationCode: { $in: affectedStationArr },
    })
      .limit(batchLimit)
      .lean();

    for (const ride of activeRides) {
      const boardedCount = await RideParticipantModel.countDocuments({
        rideId: ride._id,
        status: "boarded",
      });
      const isBoardedOrInProgress = ride.status === "in_progress" || boardedCount > 0;
      if (isBoardedOrInProgress) {
        summary.boardedRidesProtectedCount++;
      }
      const actionTaken = isBoardedOrInProgress
        ? "boarded_informational_alert_only"
        : "unboarded_disruption_warning";

      const participants = await RideParticipantModel.find({
        rideId: ride._id,
        status: { $nin: ["cancelled", "dropped_off", "no_show"] },
      }).lean();

      const recipientPairs: Array<{ uid: mongoose.Types.ObjectId; role: string }> = [
        { uid: ride.driverUserId, role: "driver" },
        ...participants.map((p) => ({ uid: p.passengerUserId, role: "passenger" })),
      ];

      for (const rec of recipientPairs) {
        const sent = await recordAndNotifyOnce({
          disruptionId: primaryDisruption._id,
          disruptionVersion: primaryDisruption.version,
          dataMode: mode,
          recipientUserId: rec.uid,
          recipientRole: rec.role,
          targetType: "ride",
          targetId: ride._id,
          actionTaken,
          title: isBoardedOrInProgress
            ? `Transit Informational Alert (${ride.pickupStationCode})`
            : `Pickup Disruption Warning (${ride.pickupZoneCode})`,
          body: isBoardedOrInProgress
            ? `${primaryDisruption.title}. Your active onboard trip was NOT altered; view corridor status if planning onward connections.`
            : `${primaryDisruption.title}. Review zone accessibility or cancel safely prior to boarding.`,
          deepLink: rec.role === "driver" ? "/driver/positioning" : "/passenger/rides",
          rideId: ride._id,
          nowUtc,
        });
        if (sent) summary.rideAlertsIssued++;
      }
    }

    // 5. Phase 9: Require fresh per-occurrence consent for pre-handoff affected commute occurrences
    const preHandoffOccurrences = await CommuteOccurrenceModel.find({
      dataMode: mode,
      active: true,
      status: { $in: ["review_available", "consented"] },
      desiredDepartureUtc: {
        $gte: new Date(nowUtc.getTime() - 30 * 60_000),
        $lte: new Date(nowUtc.getTime() + 6 * 3600_000),
      },
      $or: [
        ...(stationArr.length ? [{ stationCode: { $in: stationArr } }] : []),
        ...(zoneArr.length ? [{ pickupZoneCode: { $in: zoneArr } }] : []),
      ],
    }).limit(batchLimit);

    for (const occ of preHandoffOccurrences) {
      const flipped = await CommuteOccurrenceModel.findOneAndUpdate(
        {
          _id: occ._id,
          version: occ.version,
          status: { $in: ["review_available", "consented"] },
        },
        {
          $set: {
            status: "review_available",
            perOccurrenceConsentGranted: false,
            consentedAtUtc: null,
            consentedQuoteHash: null,
            reviewSnapshot: null,
            lastErrorCode: "DISRUPTION_RE_REVIEW_REQUIRED",
            lastErrorNote: `Disruption ${primaryDisruption.disruptionCode} affects ${occ.pickupZoneCode}; explicit fresh review & consent required.`,
          },
          $inc: { version: 1 },
        },
        { new: true }
      );
      if (!flipped) continue;

      summary.commuteOccurrencesFlagged++;
      await recordAndNotifyOnce({
        disruptionId: primaryDisruption._id,
        disruptionVersion: primaryDisruption.version,
        dataMode: mode,
        recipientUserId: flipped.passengerUserId,
        recipientRole: "passenger",
        targetType: "commute_occurrence",
        targetId: flipped._id,
        actionTaken: "consent_invalidated_for_review",
        title: `Commute Occurrence Needs Fresh Review (${flipped.localDate})`,
        body: `${primaryDisruption.title} impacts ${flipped.stationCode} (${flipped.pickupZoneCode}). Re-review alternatives and provide fresh consent before dispatch.`,
        deepLink: "/passenger/commutes",
        nowUtc,
      });
    }
  }

  return summary;
}

export async function runDisruptionReconciliationTick(
  nowUtc: Date = new Date(),
  options: { pollExternalFeed?: boolean } = {}
) {
  const leaseKey = "disruption_reconciliation_worker";
  const leaseUntil = new Date(
    nowUtc.getTime() + env.DISRUPTIONS_WORKER_LEASE_SECONDS * 1000
  );

  const lease = await DisruptionJobLeaseModel.findOneAndUpdate(
    {
      leaseKey,
      $or: [
        { leasedUntilUtc: { $lte: nowUtc } },
        { holderId: WORKER_INSTANCE_ID },
      ],
    },
    {
      $set: {
        leaseKey,
        holderId: WORKER_INSTANCE_ID,
        leasedUntilUtc: leaseUntil,
        lastHeartbeatUtc: nowUtc,
      },
    },
    { upsert: true, new: true }
  ).catch((err: unknown) => {
    if ((err as { code?: number })?.code === 11000) return null;
    throw err;
  });

  if (!lease) {
    return {
      acquiredLease: false,
      expiredCount: 0,
      polledFeed: false,
      propagation: null,
    };
  }

  // 1. Expire published disruptions past effectiveEndUtc cleanly without claiming service resumed
  const expireTarget = await ServiceDisruptionModel.find({
    lifecycleState: "published",
    active: true,
    effectiveEndUtc: { $ne: null, $lte: nowUtc },
  }).limit(env.DISRUPTIONS_WORKER_BATCH_SIZE);

  let expiredCount = 0;
  for (const d of expireTarget) {
    const upd = await ServiceDisruptionModel.findOneAndUpdate(
      { _id: d._id, version: d.version, lifecycleState: "published" },
      {
        $set: {
          lifecycleState: "expired",
          active: false,
          uncertaintyNote:
            "Effective window elapsed without explicit restoration confirmation; verify station status.",
        },
        $inc: { version: 1 },
      },
      { new: true }
    );
    if (upd) {
      expiredCount++;
      emitToRole("passenger", "disruption.status.updated", {
        disruptionCode: upd.disruptionCode,
        lifecycleState: "expired",
        dataMode: upd.dataMode,
        atUtc: nowUtc.toISOString(),
      });
    }
  }

  // 2. Poll external feed only if enabled & authorized
  let polledFeed = false;
  if (options.pollExternalFeed && env.DISRUPTIONS_AUTH_FEED_ENABLED) {
    await pollAuthorizedFeedSafely({ nowUtc });
    polledFeed = true;
  }

  // 3. Propagate bounded impacts across Phases 6-9
  const propagation = await propagateDisruptionImpacts(
    nowUtc,
    env.DISRUPTIONS_WORKER_BATCH_SIZE
  );

  await DisruptionJobLeaseModel.updateOne(
    { _id: lease._id },
    {
      $set: {
        lastRunAtUtc: nowUtc,
        lastSummary: { expiredCount, polledFeed, ...propagation },
      },
    }
  );

  return {
    acquiredLease: true,
    expiredCount,
    polledFeed,
    propagation,
  };
}

export function startDisruptionWorker(): () => void {
  const reconcileMs = env.DISRUPTIONS_RECONCILE_INTERVAL_SECONDS * 1000;
  const pollEveryMs = env.DISRUPTIONS_POLL_INTERVAL_SECONDS * 1000;
  let lastPollMs = 0;

  const timer = setInterval(() => {
    const now = new Date();
    const shouldPoll =
      env.DISRUPTIONS_AUTH_FEED_ENABLED && now.getTime() - lastPollMs >= pollEveryMs;
    if (shouldPoll) lastPollMs = now.getTime();
    void runDisruptionReconciliationTick(now, { pollExternalFeed: shouldPoll }).catch(
      (err) => {
        logger.warn({ err: String(err) }, "Disruption reconciliation tick skipped");
      }
    );
  }, reconcileMs);
  timer.unref();
  return () => clearInterval(timer);
}
