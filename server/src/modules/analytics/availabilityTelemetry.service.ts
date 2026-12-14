import type mongoose from "mongoose";
import type { PositioningDataMode } from "../../models/DriverAvailability.model.js";
import {
  DriverAvailabilityIntervalModel,
  type DriverAvailabilityIntervalState,
} from "../../models/DriverAvailabilityInterval.model.js";

export async function closeDriverAvailabilityIntervals(params: {
  driverProfileId: mongoose.Types.ObjectId | string;
  endedAtUtc: Date;
  endReason: string;
}): Promise<number> {
  const activeIntervals = await DriverAvailabilityIntervalModel.find({
    driverProfileId: params.driverProfileId,
    active: true,
  });

  let closed = 0;
  for (const seg of activeIntervals) {
    // Clamp interval end to its heartbeat expiry deadline so expired intervals
    // never over-report covered online time up to a late cleanup sweep.
    const effectiveEnd =
      seg.expiresAtUtc && seg.expiresAtUtc.getTime() < params.endedAtUtc.getTime()
        ? seg.expiresAtUtc
        : params.endedAtUtc;
    const clampedEnd =
      effectiveEnd.getTime() < seg.startedAtUtc.getTime()
        ? seg.startedAtUtc
        : effectiveEnd;
    const res = await DriverAvailabilityIntervalModel.findOneAndUpdate(
      { _id: seg._id, active: true },
      {
        $set: {
          active: false,
          endedAtUtc: clampedEnd,
          endReason: params.endReason.slice(0, 160),
        },
        $inc: { version: 1 },
      }
    );
    if (res) closed += 1;
  }
  return closed;
}

export async function recordAvailabilityTransitionInterval(params: {
  driverProfileId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  operatorId?: mongoose.Types.ObjectId | null;
  vehicleId?: mongoose.Types.ObjectId | null;
  dataMode: PositioningDataMode;
  status: DriverAvailabilityIntervalState;
  atUtc: Date;
  expiresAtUtc: Date;
  reason?: string;
}): Promise<void> {
  const currentActive = await DriverAvailabilityIntervalModel.findOne({
    driverProfileId: params.driverProfileId,
    active: true,
  }).sort({ startedAtUtc: -1 });

  if (
    currentActive &&
    currentActive.status === params.status &&
    currentActive.dataMode === params.dataMode &&
    String(currentActive.vehicleId ?? "") === String(params.vehicleId ?? "") &&
    String(currentActive.operatorId ?? "") === String(params.operatorId ?? "")
  ) {
    await DriverAvailabilityIntervalModel.updateOne(
      { _id: currentActive._id, active: true },
      {
        $set: { expiresAtUtc: params.expiresAtUtc },
        $inc: { version: 1 },
      }
    );
    return;
  }

  await closeDriverAvailabilityIntervals({
    driverProfileId: params.driverProfileId,
    endedAtUtc: params.atUtc,
    endReason: params.reason ?? `Transitioned to ${params.status}`,
  });

  await DriverAvailabilityIntervalModel.create({
    driverProfileId: params.driverProfileId,
    userId: params.userId,
    operatorId: params.operatorId ?? null,
    vehicleId: params.vehicleId ?? null,
    dataMode: params.dataMode,
    status: params.status,
    startedAtUtc: params.atUtc,
    endedAtUtc: null,
    expiresAtUtc: params.expiresAtUtc,
    endReason: null,
    active: true,
    version: 1,
  });
}

export async function refreshAvailabilityIntervalExpiry(params: {
  driverProfileId: mongoose.Types.ObjectId;
  expiresAtUtc: Date;
}): Promise<void> {
  await DriverAvailabilityIntervalModel.updateMany(
    { driverProfileId: params.driverProfileId, active: true },
    { $set: { expiresAtUtc: params.expiresAtUtc }, $inc: { version: 1 } }
  );
}
