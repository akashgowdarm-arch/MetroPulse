import mongoose from "mongoose";
import type { PositioningDataMode } from "../../models/DriverAvailability.model.js";
import { DriverAvailabilityModel } from "../../models/DriverAvailability.model.js";
import { DriverCurrentLocationModel } from "../../models/DriverCurrentLocation.model.js";
import { DriverProfileModel, type IDriverProfile } from "../../models/DriverProfile.model.js";
import { MobilityOperatorModel } from "../../models/MobilityOperator.model.js";
import { RideModel } from "../../models/Ride.model.js";
import { DriverOfferModel } from "../../models/DriverOffer.model.js";
import { RideParticipantModel } from "../../models/RideParticipant.model.js";
import { RideRequestModel } from "../../models/RideRequest.model.js";
import { PositioningCommitmentModel } from "../../models/PositioningCommitment.model.js";
import { PositioningRecommendationModel } from "../../models/PositioningRecommendation.model.js";
import { UserModel, type IUser } from "../../models/User.model.js";
import { VehicleModel, type IVehicle } from "../../models/Vehicle.model.js";
import { ZoneAllocationCounterModel } from "../../models/ZoneAllocationCounter.model.js";
import { recordAuditLog } from "../../services/audit.service.js";
import { emitToUser } from "../../sockets/index.js";
import { maskIdentifier } from "../../utils/crypto.js";
import { closeDriverAvailabilityIntervals } from "../analytics/availabilityTelemetry.service.js";

export interface EligibilityChecklistItem {
  key: string;
  label: string;
  passed: boolean;
  blockingInSimulated: boolean;
  blockingInReal: boolean;
  detail: string;
}

export interface DriverEligibilityResult {
  eligible: boolean;
  dataMode: PositioningDataMode;
  user: IUser | null;
  driverProfile: IDriverProfile | null;
  activeVehicle: IVehicle | null;
  blockingReasons: string[];
  advisories: string[];
  checklist: EligibilityChecklistItem[];
}

export async function evaluateDriverEligibility(
  userId: string | mongoose.Types.ObjectId,
  dataMode: PositioningDataMode = "SIMULATED"
): Promise<DriverEligibilityResult> {
  const user = await UserModel.findById(userId);
  const driverProfile = user ? await DriverProfileModel.findOne({ userId: user._id }) : null;

  let activeVehicle: IVehicle | null = null;
  if (driverProfile) {
    if (driverProfile.activeVehicleId) {
      activeVehicle = await VehicleModel.findOne({
        _id: driverProfile.activeVehicleId,
        $or: [{ ownerUserId: user!._id }, { assignedDriverId: driverProfile._id }],
      });
    }
    if (!activeVehicle) {
      activeVehicle = await VehicleModel.findOne({
        $or: [{ assignedDriverId: driverProfile._id }, { ownerUserId: user!._id }],
        verificationStatus: "approved",
        operationalStatus: "active",
      }).sort({ updatedAt: -1 });
    }
  }

  let operatorApproved = true;
  let operatorDetail = "Independent driver (no operator affiliation required).";
  const operatorId = activeVehicle?.operatorId ?? driverProfile?.operatorId ?? null;
  if (operatorId) {
    const op = await MobilityOperatorModel.findById(operatorId);
    operatorApproved =
      Boolean(op) &&
      op!.verificationStatus === "approved" &&
      op!.operationalStatus === "active";
    operatorDetail = op
      ? `Operator ${op.organizationName}: verification=${op.verificationStatus}, status=${op.operationalStatus}`
      : "Referenced mobility operator record was not found.";
  }

  const accountPassed =
    Boolean(user) && user!.role === "driver" && user!.status === "active";
  const profileApproved =
    Boolean(driverProfile) && driverProfile!.verificationStatus === "approved";
  const noRestrictions =
    Boolean(driverProfile) && (driverProfile!.restrictions?.length ?? 0) === 0;
  const vehicleApproved =
    Boolean(activeVehicle) &&
    activeVehicle!.verificationStatus === "approved" &&
    activeVehicle!.operationalStatus === "active" &&
    activeVehicle!.seatingCapacity >= 1;
  const permitDeclared = Boolean(activeVehicle?.permitInfo?.commercialPermitDeclared);

  const checklist: EligibilityChecklistItem[] = [
    {
      key: "account_active",
      label: "Active driver account",
      passed: accountPassed,
      blockingInSimulated: true,
      blockingInReal: true,
      detail: user
        ? `Account role=${user.role}, status=${user.status}`
        : "User record not found.",
    },
    {
      key: "driver_verified",
      label: "Administrator-approved driver profile",
      passed: profileApproved,
      blockingInSimulated: true,
      blockingInReal: true,
      detail: driverProfile
        ? `Driver verification status=${driverProfile.verificationStatus}`
        : "Driver profile has not been initialized.",
    },
    {
      key: "no_restrictions",
      label: "No active operational restrictions",
      passed: noRestrictions,
      blockingInSimulated: true,
      blockingInReal: true,
      detail: driverProfile
        ? noRestrictions
          ? "No active restrictions on driver profile."
          : `Active restrictions: ${driverProfile.restrictions.join(", ")}`
        : "Driver profile missing.",
    },
    {
      key: "vehicle_approved",
      label: "Verified active vehicle with seat capacity",
      passed: vehicleApproved,
      blockingInSimulated: true,
      blockingInReal: true,
      detail: activeVehicle
        ? `${maskIdentifier(activeVehicle.registrationNumber)} (${activeVehicle.vehicleCategory}, ${activeVehicle.seatingCapacity} seats, verification=${activeVehicle.verificationStatus}, status=${activeVehicle.operationalStatus})`
        : "No approved active vehicle assigned or owned.",
    },
    {
      key: "operator_verified",
      label: "Operator verification (if affiliated)",
      passed: operatorApproved,
      blockingInSimulated: true,
      blockingInReal: true,
      detail: operatorDetail,
    },
    {
      key: "commercial_permit",
      label: "Commercial permit declaration",
      passed: permitDeclared,
      blockingInSimulated: false,
      blockingInReal: true,
      detail: permitDeclared
        ? "Commercial permit declared on active vehicle."
        : "Commercial permit is not declared on active vehicle; real operational positioning requires verified commercial authorization.",
    },
  ];

  const blockingReasons = checklist
    .filter((item) => {
      if (item.passed) return false;
      return dataMode === "REAL" ? item.blockingInReal : item.blockingInSimulated;
    })
    .map((item) => item.detail);

  const advisories = checklist
    .filter((item) => !item.passed && !(dataMode === "REAL" ? item.blockingInReal : item.blockingInSimulated))
    .map((item) => item.detail);

  return {
    eligible: blockingReasons.length === 0,
    dataMode,
    user,
    driverProfile,
    activeVehicle,
    blockingReasons,
    advisories,
    checklist,
  };
}

export async function invalidateDriverPositioningState(params: {
  userId: string | mongoose.Types.ObjectId;
  reason: string;
  correlationId?: string;
  actorUserId?: string;
  actorRole?: string;
  revokeLocationConsent?: boolean;
}): Promise<{ cancelledCommitments: number; expiredRecommendations: number; deletedLocations: number }> {
  const userObjId =
    typeof params.userId === "string"
      ? new mongoose.Types.ObjectId(params.userId)
      : params.userId;

  const now = new Date();
  const driverProfile = await DriverProfileModel.findOne({ userId: userObjId });

  const availUpdate: Record<string, unknown> = {
    status: "offline",
    activeVehicleId: null,
    declaredAvailableSeats: 0,
    expiresAtUtc: null,
    offlineReason: params.reason,
  };
  if (params.revokeLocationConsent) {
    availUpdate.locationConsentGranted = false;
    availUpdate.locationConsentUpdatedAtUtc = now;
  }

  await DriverAvailabilityModel.findOneAndUpdate(
    { userId: userObjId },
    {
      $set: availUpdate,
      $inc: { version: 1 },
    }
  );

  if (driverProfile) {
    driverProfile.availabilityStatus = "offline";
    await driverProfile.save();
    await closeDriverAvailabilityIntervals({
      driverProfileId: driverProfile._id,
      endedAtUtc: now,
      endReason: params.reason,
    }).catch(() => undefined);
  }

  const deletedLocRes = await DriverCurrentLocationModel.deleteMany({ userId: userObjId });

  const activeCommitments = await PositioningCommitmentModel.find({
    userId: userObjId,
    active: true,
  });

  let cancelledCommitments = 0;
  for (const commitment of activeCommitments) {
    const flipped = await PositioningCommitmentModel.findOneAndUpdate(
      { _id: commitment._id, active: true },
      {
        $set: {
          status: "cancelled",
          active: false,
          cancelledAtUtc: now,
          cancelReason: params.reason,
        },
        $inc: { version: 1 },
      },
      { new: true }
    );
    if (flipped) {
      cancelledCommitments += 1;
      await ZoneAllocationCounterModel.findOneAndUpdate(
        {
          zoneId: flipped.zoneId,
          dataMode: flipped.dataMode,
          activeCount: { $gt: 0 },
        },
        {
          $inc: { activeCount: -1, version: 1 },
          $set: { updatedAtUtc: now },
        }
      );
    }
  }

  const recRes = await PositioningRecommendationModel.updateMany(
    {
      userId: userObjId,
      status: { $in: ["offered", "accepted"] },
    },
    {
      $set: {
        status: "cancelled",
        respondedAtUtc: now,
      },
    }
  );

  // Also cancel any pending Phase 8 ride offers and active unassigned/assigned rides safely
  const pendingOffers = await DriverOfferModel.find({
    driverUserId: userObjId,
    active: true,
    status: "pending",
  });
  for (const off of pendingOffers) {
    await DriverOfferModel.updateOne(
      { _id: off._id },
      { $set: { status: "cancelled", active: false, respondedAtUtc: now, declineReason: params.reason } }
    );
    await RideRequestModel.updateOne(
      { _id: off.rideRequestId, active: true, status: "offer_pending" },
      {
        $set: { status: "searching" },
        $addToSet: { rejectedDriverProfileIds: off.driverProfileId },
        $inc: { version: 1, offerRoundsCompleted: 1 },
      }
    );
  }
  const activeRide = await RideModel.findOne({ driverUserId: userObjId, active: true });
  if (activeRide) {
    const hasBoarded = await RideParticipantModel.exists({
      rideId: activeRide._id,
      status: "boarded",
    });
    const nextStatus = hasBoarded ? "interrupted" : "cancelled";
    await RideModel.updateOne(
      { _id: activeRide._id },
      {
        $set: {
          status: nextStatus,
          active: false,
          cancelledAtUtc: nextStatus === "cancelled" ? now : null,
          interruptedAtUtc: nextStatus === "interrupted" ? now : null,
          terminalReasonCode: "DRIVER_POSITIONING_OR_ACCOUNT_INVALIDATED",
          terminalReasonNote: params.reason,
          latestDriverLocation: null,
        },
        $inc: { aggregateVersion: 1 },
      }
    );
    await RideParticipantModel.updateMany(
      { rideId: activeRide._id, active: true },
      { $set: { active: false, terminalReason: params.reason } }
    );
  }

  await recordAuditLog({
    actorUserId: params.actorUserId ?? String(userObjId),
    actorRole: params.actorRole ?? "system",
    actionType: "DRIVER_POSITIONING_INVALIDATED",
    targetResource: "DriverAvailability",
    targetId: String(userObjId),
    safeMetadata: {
      reason: params.reason,
      cancelledCommitments,
      expiredRecommendations: recRes.modifiedCount,
      deletedLocations: deletedLocRes.deletedCount,
    },
    correlationId: params.correlationId,
    result: "success",
  });

  emitToUser(String(userObjId), "positioning:invalidated", {
    reason: params.reason,
    atUtc: now.toISOString(),
  });

  return {
    cancelledCommitments,
    expiredRecommendations: recRes.modifiedCount,
    deletedLocations: deletedLocRes.deletedCount,
  };
}
