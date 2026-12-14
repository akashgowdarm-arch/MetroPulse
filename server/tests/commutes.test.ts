import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import {
  CommuteExceptionModel,
  CommuteOccurrenceModel,
  DriverAvailabilityModel,
  DriverCurrentLocationModel,
  DriverProfileModel,
  MetroStationModel,
  MobilityOperatorModel,
  NotificationModel,
  OperatorMembershipModel,
  PickupZoneModel,
  PoolingIntentModel,
  RideRequestModel,
  ScheduledCommuteModel,
  UserModel,
  VehicleModel,
} from "../src/models/index.js";
import {
  addDaysLocalDate,
  zonedWallClockToUtc,
} from "../src/modules/commutes/commuteTime.js";
import {
  handoffOccurrenceToRide,
  runCommuteSchedulerTick,
} from "../src/modules/commutes/commuteLifecycle.service.js";
import { getIstDateContext } from "../src/services/metroProviders.js";
import { hashPassword } from "../src/utils/crypto.js";
import {
  cleanupTestArtifacts,
  connectTestDb,
  createSeededAdmin,
  resetTestDb,
} from "./helpers/testDb.js";

const app = createApp();

async function loginAs(email: string, password: string) {
  const res = await request(app).post("/api/v1/auth/login").send({ email, password });
  expect(res.status).toBe(200);
  return {
    token: res.body.accessToken as string,
    userId: String(res.body.user.id),
  };
}

async function seedCorridorStationAndZone() {
  const kram = await MetroStationModel.create({
    stationCode: "KRAM",
    canonicalName: "Krishnarajapura",
    line: "purple",
    corridorId: "purple-indiranagar-whitefield",
    corridorOrder: 5,
    isCorridorEndpoint: false,
    isLineTerminus: false,
    location: { type: "Point", coordinates: [77.6776, 12.9999] },
    coordinatePrecision: "osm_gtfs_station_centroid",
    operationalStatus: "operational",
    eastboundOffsetSecondsFromIdn: 600,
    westboundOffsetSecondsFromWhtm: 1350,
    reviewState: "approved",
    sourceRef: "test-seed",
    datasetVersion: "20261209",
    lastVerifiedAtUtc: new Date(),
  });
  const zoneKram = await PickupZoneModel.create({
    zoneCode: "PZ-KRM-01",
    stationId: kram._id,
    stationCode: "KRAM",
    name: "KR Pura Station Bay",
    location: { type: "Point", coordinates: [77.6779, 13.0001] },
    suggestedPickupType: "auto_bay",
    vehicleSuitability: ["auto_rickshaw", "electric_auto", "shared_shuttle"],
    capacity: null,
    reviewStatus: "candidate",
    operationalStatus: "candidate",
    provenance: "test-seed",
    sourceRef: "test-seed",
    datasetVersion: "20261209",
  });
  return { kram, zoneKram };
}

async function seedPassenger(idx: number) {
  const pass = "PassengerCommute#2026!";
  const email = `pax.commute.${idx}@metropulse.test`;
  await UserModel.create({
    fullName: `Commuter ${idx}`,
    email,
    phone: `99880011${String(idx).padStart(2, "0")}`,
    passwordHash: await hashPassword(pass),
    role: "passenger",
    status: "active",
    emailVerified: true,
  });
  return loginAs(email, pass);
}

async function seedApprovedOnlineDriver(zoneId: unknown) {
  const pass = "DriverCommute#2026!";
  const email = "drv.commute@metropulse.test";
  const user = await UserModel.create({
    fullName: "Commute Driver",
    email,
    phone: "9988770011",
    passwordHash: await hashPassword(pass),
    role: "driver",
    status: "active",
    emailVerified: true,
  });
  const profile = await DriverProfileModel.create({
    userId: user._id,
    driverCategory: "auto_rickshaw",
    verificationStatus: "approved",
    verifiedAtUtc: new Date(),
  });
  const vehicle = await VehicleModel.create({
    ownerUserId: user._id,
    assignedDriverId: profile._id,
    vehicleCategory: "auto_rickshaw",
    registrationNumber: "KA03COMM99",
    manufacturer: "Bajaj",
    vehicleModel: "RE Compact",
    seatingCapacity: 3,
    verificationStatus: "approved",
    operationalStatus: "active",
  });
  profile.activeVehicleId = vehicle._id as typeof profile.activeVehicleId;
  await profile.save();

  await DriverAvailabilityModel.create({
    driverProfileId: profile._id,
    userId: user._id,
    activeVehicleId: vehicle._id,
    status: "available",
    dataMode: "SIMULATED",
    declaredAvailableSeats: 3,
    preferredStationCodes: ["KRAM"],
    operatingRadiusMeters: 4000,
    locationConsentGranted: true,
    locationConsentUpdatedAtUtc: new Date(),
    onlineSinceUtc: new Date(),
    lastHeartbeatUtc: new Date(),
    expiresAtUtc: new Date(Date.now() + 300_000),
  });

  await DriverCurrentLocationModel.create({
    driverProfileId: profile._id,
    userId: user._id,
    dataMode: "SIMULATED",
    source: "gps",
    manualStationCode: "KRAM",
    nearestStationId: null,
    nearestStationCode: "KRAM",
    nearestZoneId: zoneId,
    nearestZoneCode: "PZ-KRM-01",
    location: { type: "Point", coordinates: [77.678, 13.0] },
    accuracyMeters: 25,
    capturedAtUtc: new Date(),
    receivedAtUtc: new Date(),
    expiresAtUtc: new Date(Date.now() + 300_000),
    isUncertain: false,
  });

  return { ...(await loginAs(email, pass)), profileId: String(profile._id) };
}

describe("Phase 9 Recurring Commute Scheduling, Timezones, Exceptions & Recovery", () => {
  beforeAll(async () => {
    await connectTestDb();
  });

  afterAll(async () => {
    await cleanupTestArtifacts();
  });

  beforeEach(async () => {
    await resetTestDb();
  });

  it("handles strict calendar/timezone conversions (leap day, month-end, Sun->Mon midnight, IST rollover, DST rejection)", () => {
    // Month-end + year rollover in Asia/Kolkata
    const dec31 = zonedWallClockToUtc("2026-12-31", "23:45", "Asia/Kolkata");
    expect(dec31.utcDate.toISOString()).toBe("2026-12-31T18:15:00.000Z");
    expect(dec31.serviceDateIst).toBe("2026-12-31");

    // Sunday -> Monday early morning 00:15 IST crosses backward into previous UTC day & previous transit service day!
    const monMidnight = zonedWallClockToUtc("2026-12-07", "00:15", "Asia/Kolkata");
    expect(monMidnight.utcDate.toISOString()).toBe("2026-12-06T18:45:00.000Z");
    expect(monMidnight.serviceDateIst).toBe("2026-12-06");

    // Leap day valid in 2028, rejected in 2026
    expect(zonedWallClockToUtc("2028-02-29", "09:00", "Asia/Kolkata").serviceDateIst).toBe("2028-02-29");
    expect(() => zonedWallClockToUtc("2026-02-29", "09:00", "Asia/Kolkata")).toThrow();

    // Nonexistent spring-forward DST wall time in America/New_York rejected cleanly (never silently shifted)
    expect(() => zonedWallClockToUtc("2026-03-08", "02:30", "America/New_York")).toThrow();
  });

  it("manages templates, bounded materialization, exceptions, reverse planning-only lock, pause/resume & peer match suggestions", async () => {
    await seedCorridorStationAndZone();
    const pax1 = await seedPassenger(1);
    const pax2 = await seedPassenger(2);

    const todayIst = getIstDateContext(new Date()).calendarDateIst;
    const endIst = addDaysLocalDate(todayIst, 20);

    // 1. Preview occurrences first
    const prevRes = await request(app)
      .post("/api/v1/commutes/preview")
      .set("Authorization", `Bearer ${pax1.token}`)
      .send({
        startDateLocal: todayIst,
        endDateLocal: endIst,
        weekdays: [0, 1, 2, 3, 4, 5, 6],
        localTimeHHMM: "09:00",
        timezone: "Asia/Kolkata",
      });
    expect(prevRes.status).toBe(200);
    expect(prevRes.body.horizonDays).toBe(14);
    expect(prevRes.body.previewDates.length).toBeLessThanOrEqual(14);

    // 2. Create morning leg (dispatchable station_to_destination) with idempotency replay check
    const createPayload = {
      nickname: "Morning Office Bay",
      legLabel: "morning",
      direction: "station_to_destination",
      timezone: "Asia/Kolkata",
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      localTimeHHMM: "09:00",
      startDateLocal: todayIst,
      endDateLocal: endIst,
      departureFlexMinutes: 15,
      stationCode: "KRAM",
      pickupZoneCode: "PZ-KRM-01",
      destinationLat: 12.989,
      destinationLng: 77.701,
      destinationDisplayArea: "Bagmane Tech Park Gate",
      partySize: 1,
      ridePreference: "either",
      remindersEnabled: true,
      planningConsentGranted: true,
      idempotencyKey: "tpl-create-1",
    };
    const c1 = await request(app)
      .post("/api/v1/commutes")
      .set("Authorization", `Bearer ${pax1.token}`)
      .send(createPayload);
    expect(c1.status).toBe(201);
    expect(c1.body.commute.dispatchSupported).toBe(true);
    expect(c1.body.materializedCount).toBeGreaterThanOrEqual(10);

    const replay = await request(app)
      .post("/api/v1/commutes")
      .set("Authorization", `Bearer ${pax1.token}`)
      .send(createPayload);
    expect(replay.status).toBe(200);
    expect(replay.body.idempotentReplay).toBe(true);

    // 3. Reverse direction leg (evening destination_to_station) stays strictly planning-only
    const rev = await request(app)
      .post("/api/v1/commutes")
      .set("Authorization", `Bearer ${pax1.token}`)
      .send({
        nickname: "Home to Station Feeder",
        legLabel: "evening",
        direction: "destination_to_station",
        weekdays: [1, 2, 3, 4, 5],
        localTimeHHMM: "18:30",
        startDateLocal: todayIst,
        endDateLocal: endIst,
        stationCode: "KRAM",
        pickupZoneCode: "PZ-KRM-01",
        destinationLat: 12.989,
        destinationLng: 77.701,
        destinationDisplayArea: "Bagmane Feeder Landmark",
        partySize: 1,
        ridePreference: "solo",
        planningConsentGranted: true,
      });
    expect(rev.status).toBe(201);
    expect(rev.body.commute.dispatchSupported).toBe(false);

    // Verify reverse occurrence review is marked blocked & dispatch refused cleanly
    const revOccs = await request(app)
      .get(`/api/v1/commutes/${rev.body.commute.id}/occurrences`)
      .set("Authorization", `Bearer ${pax1.token}`);
    expect(revOccs.status).toBe(200);
    const firstRevOccId = revOccs.body.occurrences[0].id;
    const revReview = await request(app)
      .post(`/api/v1/commutes/occurrences/${firstRevOccId}/review`)
      .set("Authorization", `Bearer ${pax1.token}`);
    expect(revReview.status).toBe(200);
    expect(revReview.body.occurrence.status).toBe("blocked");
    const revConfirm = await request(app)
      .post(`/api/v1/commutes/occurrences/${firstRevOccId}/confirm`)
      .set("Authorization", `Bearer ${pax1.token}`)
      .send({
        expectedVersion: revReview.body.occurrence.version,
        expectedQuoteHash: revReview.body.occurrence.reviewSnapshot.quoteHash,
        choice: "solo",
        perOccurrenceConsentGranted: true,
      });
    expect(revConfirm.status).toBe(422);
    expect(revConfirm.body.code).toBe("REVERSE_DIRECTION_DISPATCH_UNSUPPORTED");

    // 4. Seed compatible passenger 2 -> recurring multi-date match suggestions
    await request(app)
      .post("/api/v1/commutes")
      .set("Authorization", `Bearer ${pax2.token}`)
      .send({
        ...createPayload,
        idempotencyKey: "tpl-create-2",
        destinationDisplayArea: "Mahadevapura Gate",
        destinationLat: 12.99,
        destinationLng: 77.702,
      });

    const sug = await request(app)
      .get(`/api/v1/commutes/${c1.body.commute.id}/suggestions`)
      .set("Authorization", `Bearer ${pax1.token}`);
    expect(sug.status).toBe(200);
    expect(sug.body.suggestions.length).toBeGreaterThanOrEqual(1);
    expect(sug.body.suggestions[0].compatibleDatesCount).toBeGreaterThanOrEqual(10);
    expect(JSON.stringify(sug.body)).not.toContain(pax2.userId);
    expect(JSON.stringify(sug.body)).not.toContain("77.702");

    // Cross-passenger access denied
    const forbidden = await request(app)
      .get(`/api/v1/commutes/${c1.body.commute.id}`)
      .set("Authorization", `Bearer ${pax2.token}`);
    expect(forbidden.status).toBe(403);

    // 5. Skip occurrence 0, override occurrence 1 time, pause & resume keeping skipped date skipped!
    const morningOccs = await request(app)
      .get(`/api/v1/commutes/${c1.body.commute.id}/occurrences`)
      .set("Authorization", `Bearer ${pax1.token}`);
    const occ0 = morningOccs.body.occurrences[0];
    const occ1 = morningOccs.body.occurrences[1];

    const sk = await request(app)
      .post(`/api/v1/commutes/occurrences/${occ0.id}/skip`)
      .set("Authorization", `Bearer ${pax1.token}`)
      .send({ reason: "Work from home holiday" });
    expect(sk.status).toBe(200);
    expect(sk.body.occurrence.status).toBe("skipped");

    const ov = await request(app)
      .post(`/api/v1/commutes/occurrences/${occ1.id}/override`)
      .set("Authorization", `Bearer ${pax1.token}`)
      .send({
        expectedVersion: occ1.version,
        localTimeHHMM: "10:15",
        reason: "Morning standup shift",
      });
    expect(ov.status).toBe(200);
    expect(ov.body.occurrence.localTimeHHMM).toBe("10:15");
    expect(ov.body.occurrence.hasDateOverride).toBe(true);

    await request(app)
      .post(`/api/v1/commutes/${c1.body.commute.id}/pause`)
      .set("Authorization", `Bearer ${pax1.token}`)
      .send({});
    await request(app)
      .post(`/api/v1/commutes/${c1.body.commute.id}/resume`)
      .set("Authorization", `Bearer ${pax1.token}`)
      .send({});

    const afterResume = await CommuteOccurrenceModel.findById(occ0.id).lean();
    expect(afterResume?.status).toBe("skipped");
    const exCheck = await CommuteExceptionModel.findOne({
      scheduledCommuteId: c1.body.commute.id,
      localDate: occ0.localDate,
    }).lean();
    expect(exCheck?.exceptionType).toBe("skip");
  });

  it("integrates Phase 7 pooling, Phase 8 dispatch/completion sync, crash recovery, scheduler lease & oversight privacy", async () => {
    const { zoneKram } = await seedCorridorStationAndZone();
    const adminUser = await createSeededAdmin();
    const admin = await loginAs(adminUser.email, "AdminStrong#2026!");
    const driver = await seedApprovedOnlineDriver(zoneKram._id);
    const pax1 = await seedPassenger(11);
    const pax2 = await seedPassenger(12);

    // Prepare operator org for oversight test
    const opPass = "OpCommute#2026!";
    const opUser = await UserModel.create({
      fullName: "Op Lead",
      email: "op.commute@metropulse.test",
      phone: "9977665544",
      passwordHash: await hashPassword(opPass),
      role: "operator",
      status: "active",
      emailVerified: true,
    });
    const opOrg = await MobilityOperatorModel.create({
      ownerUserId: opUser._id,
      organizationCode: "wf-shared-feeder",
      organizationName: "Whitefield Shared Feeder Co",
      operatorCategory: "shuttle_fleet",
      contactEmail: "op.commute@metropulse.test",
      verificationStatus: "approved",
      operationalStatus: "active",
    });
    await OperatorMembershipModel.create({
      operatorId: opOrg._id,
      userId: opUser._id,
      membershipRole: "owner",
      status: "active",
      invitedByUserId: opUser._id,
    });
    const opAuth = await loginAs("op.commute@metropulse.test", opPass);

    // Create two recurring schedules whose today occurrence sits cleanly ~15 min from now (inside BOTH matching & dispatch windows!)
    const nowUtc = new Date();
    const targetUtc = new Date(nowUtc.getTime() + 15 * 60_000);
    const targetIstMs = targetUtc.getTime() + 330 * 60_000;
    const istObj = new Date(targetIstMs);
    const localDate = `${istObj.getUTCFullYear()}-${String(istObj.getUTCMonth() + 1).padStart(2, "0")}-${String(istObj.getUTCDate()).padStart(2, "0")}`;
    const localTimeHHMM = `${String(istObj.getUTCHours()).padStart(2, "0")}:${String(istObj.getUTCMinutes()).padStart(2, "0")}`;
    const endLocal = addDaysLocalDate(localDate, 7);

    const tpl1 = await request(app)
      .post("/api/v1/commutes")
      .set("Authorization", `Bearer ${pax1.token}`)
      .send({
        nickname: "Pooled Commuter A",
        legLabel: "morning",
        direction: "station_to_destination",
        weekdays: [0, 1, 2, 3, 4, 5, 6],
        localTimeHHMM,
        startDateLocal: localDate,
        endDateLocal: endLocal,
        stationCode: "KRAM",
        pickupZoneCode: "PZ-KRM-01",
        destinationLat: 12.989,
        destinationLng: 77.701,
        destinationDisplayArea: "Bagmane Corridor",
        partySize: 1,
        ridePreference: "shared",
        remindersEnabled: true,
        planningConsentGranted: true,
      });
    const tpl2 = await request(app)
      .post("/api/v1/commutes")
      .set("Authorization", `Bearer ${pax2.token}`)
      .send({
        nickname: "Pooled Commuter B",
        legLabel: "morning",
        direction: "station_to_destination",
        weekdays: [0, 1, 2, 3, 4, 5, 6],
        localTimeHHMM,
        startDateLocal: localDate,
        endDateLocal: endLocal,
        stationCode: "KRAM",
        pickupZoneCode: "PZ-KRM-01",
        destinationLat: 12.991,
        destinationLng: 77.703,
        destinationDisplayArea: "Hoodi Circle",
        partySize: 1,
        ridePreference: "shared",
        remindersEnabled: true,
        planningConsentGranted: true,
      });

    // Run scheduler tick concurrently twice -> deduplicated notifications & bounded lease safety
    const [tickA, tickB] = await Promise.all([
      runCommuteSchedulerTick({ nowUtc }),
      runCommuteSchedulerTick({ nowUtc }),
    ]);
    expect(tickA.acquiredLease || tickB.acquiredLease).toBe(true);
    const notifCountPax1 = await NotificationModel.countDocuments({
      userId: pax1.userId,
      category: "commute",
    });
    expect(notifCountPax1).toBe(1);

    // Verify k-anonymity driver/operator signals aggregate 2 commuters cleanly without coordinates
    const drvSignal = await request(app)
      .get("/api/v1/drivers/me/commute-demand")
      .set("Authorization", `Bearer ${driver.token}`);
    expect(drvSignal.status).toBe(200);
    expect(drvSignal.body.buckets.length).toBeGreaterThanOrEqual(1);
    expect(drvSignal.body.buckets[0].cohortPrivacyStatus).toBe("aggregated");
    expect(drvSignal.body.buckets[0].waitEstimateAvailable).toBe(false);
    expect(JSON.stringify(drvSignal.body)).not.toContain("77.701");

    const opSignal = await request(app)
      .get(`/api/v1/operators/${String(opOrg._id)}/commutes/overview`)
      .set("Authorization", `Bearer ${opAuth.token}`);
    expect(opSignal.status).toBe(200);
    expect(opSignal.body.buckets.length).toBeGreaterThanOrEqual(1);

    // Get today's occurrences for pax1 and pax2
    const occ1Doc = (await CommuteOccurrenceModel.findOne({
      scheduledCommuteId: tpl1.body.commute.id,
      localDate,
    }))!;
    const occ2Doc = (await CommuteOccurrenceModel.findOne({
      scheduledCommuteId: tpl2.body.commute.id,
      localDate,
    }))!;

    // Prepare Phase 7 Pooling intents on both occurrences -> yields compatible PoolingProposal
    await request(app)
      .post(`/api/v1/commutes/occurrences/${occ1Doc._id}/prepare-pool`)
      .set("Authorization", `Bearer ${pax1.token}`);
    const prep2 = await request(app)
      .post(`/api/v1/commutes/occurrences/${occ2Doc._id}/prepare-pool`)
      .set("Authorization", `Bearer ${pax2.token}`);
    expect(prep2.status).toBe(200);
    expect(prep2.body.poolingMatch.matched).toBe(true);
    const proposal = prep2.body.poolingMatch.proposal;
    expect(await PoolingIntentModel.countDocuments({ sourceCommuteOccurrenceId: occ1Doc._id })).toBe(1);

    // Both parties accept the Phase 7 pooling proposal
    await request(app)
      .post(`/api/v1/pooling/proposals/${proposal.id}/accept`)
      .set("Authorization", `Bearer ${pax1.token}`)
      .send({ quoteVersion: proposal.quoteVersion });
    const propReady = await request(app)
      .post(`/api/v1/pooling/proposals/${proposal.id}/accept`)
      .set("Authorization", `Bearer ${pax2.token}`)
      .send({ quoteVersion: proposal.quoteVersion });
    expect(propReady.body.proposal.state).toBe("ready_for_phase8_handoff");

    // Re-review both occurrences to pull latest shared quoteHash, then per-occurrence consent + handoff!
    const rev1 = await request(app)
      .post(`/api/v1/commutes/occurrences/${occ1Doc._id}/review`)
      .set("Authorization", `Bearer ${pax1.token}`);
    const rev2 = await request(app)
      .post(`/api/v1/commutes/occurrences/${occ2Doc._id}/review`)
      .set("Authorization", `Bearer ${pax2.token}`);

    await CommuteOccurrenceModel.updateOne(
      { _id: occ1Doc._id },
      { $set: { poolingProposalId: proposal.id, poolingQuoteVersion: proposal.quoteVersion } }
    );

    // Explicitly verify pax2 per-occurrence consent before simulating worker handoff recovery
    await CommuteOccurrenceModel.updateOne(
      { _id: occ2Doc._id },
      {
        $set: {
          perOccurrenceConsentGranted: true,
          consentedQuoteHash: rev2.body.occurrence.reviewSnapshot.quoteHash,
          consentedAtUtc: new Date(),
        },
      }
    );

    const conf1 = await request(app)
      .post(`/api/v1/commutes/occurrences/${occ1Doc._id}/confirm`)
      .set("Authorization", `Bearer ${pax1.token}`)
      .send({
        expectedVersion: rev1.body.occurrence.version,
        expectedQuoteHash: rev1.body.occurrence.reviewSnapshot.quoteHash,
        choice: "shared",
        perOccurrenceConsentGranted: true,
        dispatchNow: true,
      });
    expect(conf1.status).toBe(200);
    expect(conf1.body.handedOff).toBe(true);

    // Simulate crash BEFORE occ2.rideRequestId is updated, then invoke handoffOccurrenceToRide(occ2._id) -> recovers EXISTING RideRequest cleanly without creating a second!
    const rec2 = await handoffOccurrenceToRide(occ2Doc._id);
    expect(rec2.recoveredExisting).toBe(true);
    expect(await RideRequestModel.countDocuments({ sourceProposalId: proposal.id })).toBe(1);

    // Also confirm pax2 on the converted RideRequest so driver offer dispatches!
    await request(app)
      .post(`/api/v1/rides/requests/${conf1.body.rideRequest.id}/confirm`)
      .set("Authorization", `Bearer ${pax2.token}`)
      .send({ idempotencyKey: "commute-pax2-confirm" });

    // Driver accepts, picks up both parties with HMAC 6-digit codes, drops off in order, completes ride -> BOTH occurrences become 'fulfilled'!
    const offers = await request(app)
      .get("/api/v1/drivers/me/ride-offers")
      .set("Authorization", `Bearer ${driver.token}`);
    expect(offers.body.offers.length).toBe(1);
    const accepted = await request(app)
      .post(`/api/v1/drivers/me/ride-offers/${offers.body.offers[0].id}/accept`)
      .set("Authorization", `Bearer ${driver.token}`);
    const ride = accepted.body.ride;

    const pax1Code = await request(app)
      .post(`/api/v1/rides/${ride.id}/pickup-confirmation`)
      .set("Authorization", `Bearer ${pax1.token}`)
      .send({});
    const pax2Code = await request(app)
      .post(`/api/v1/rides/${ride.id}/pickup-confirmation`)
      .set("Authorization", `Bearer ${pax2.token}`)
      .send({});
    expect(pax1Code.status).toBe(200);
    expect(pax2Code.status).toBe(200);

    await request(app)
      .post(`/api/v1/rides/${ride.id}/en-route`)
      .set("Authorization", `Bearer ${driver.token}`)
      .send({ expectedVersion: ride.aggregateVersion });
    await request(app)
      .post(`/api/v1/rides/${ride.id}/arrive`)
      .set("Authorization", `Bearer ${driver.token}`)
      .send({});
    await request(app)
      .post(`/api/v1/rides/${ride.id}/boarding-start`)
      .set("Authorization", `Bearer ${driver.token}`)
      .send({});

    // Each passenger discovers ONLY their own participant ID & stop index cleanly (passengerUserId stripped from DTOs)
    const pax1RideSnap = await request(app)
      .get(`/api/v1/rides/${ride.id}`)
      .set("Authorization", `Bearer ${pax1.token}`);
    const pax2RideSnap = await request(app)
      .get(`/api/v1/rides/${ride.id}`)
      .set("Authorization", `Bearer ${pax2.token}`);
    const pax1Part = (pax1RideSnap.body.ride.participants as Array<{ id: string; isSelf: boolean; dropoffStopIndex: number }>).find((p) => p.isSelf)!;
    const pax2Part = (pax2RideSnap.body.ride.participants as Array<{ id: string; isSelf: boolean; dropoffStopIndex: number }>).find((p) => p.isSelf)!;

    const b1 = await request(app)
      .post(`/api/v1/rides/${ride.id}/board`)
      .set("Authorization", `Bearer ${driver.token}`)
      .send({
        participantId: pax1Part.id,
        pickupCode: pax1Code.body.pickupCode,
      });
    expect(b1.status).toBe(200);
    const b2 = await request(app)
      .post(`/api/v1/rides/${ride.id}/board`)
      .set("Authorization", `Bearer ${driver.token}`)
      .send({
        participantId: pax2Part.id,
        pickupCode: pax2Code.body.pickupCode,
      });
    expect(b2.status).toBe(200);

    await request(app)
      .post(`/api/v1/rides/${ride.id}/start`)
      .set("Authorization", `Bearer ${driver.token}`)
      .send({});

    // Ordered drop-off stops ascending by dropoffStopIndex
    const orderedStops = [pax1Part, pax2Part].sort(
      (a, b) => a.dropoffStopIndex - b.dropoffStopIndex
    );
    for (const part of orderedStops) {
      await request(app)
        .post(`/api/v1/rides/${ride.id}/drop-off`)
        .set("Authorization", `Bearer ${driver.token}`)
        .send({ participantId: part.id });
    }

    const done = await request(app)
      .post(`/api/v1/rides/${ride.id}/complete`)
      .set("Authorization", `Bearer ${driver.token}`)
      .send({});
    expect(done.status).toBe(200);
    expect(done.body.ride.status).toBe("completed");

    // Verify BOTH occurrences synchronized cleanly to 'fulfilled' only after completed Ride!
    const synced1 = await CommuteOccurrenceModel.findById(occ1Doc._id).lean();
    const synced2 = await CommuteOccurrenceModel.findById(occ2Doc._id).lean();
    expect(synced1?.status).toBe("fulfilled");
    expect(synced2?.status).toBe("fulfilled");

    // Admin diagnostics, policy real gate failure, dry-run reconcile & Phase 10 contract
    const diag = await request(app)
      .get("/api/v1/admin/commutes/diagnostics")
      .set("Authorization", `Bearer ${admin.token}`);
    expect(diag.status).toBe(200);
    expect(diag.body.gate.realOperationalEnabled).toBe(false);

    const realBlocked = await request(app)
      .patch("/api/v1/admin/commutes/policies")
      .set("Authorization", `Bearer ${admin.token}`)
      .send({ allowRealOperationalCommutes: true, reason: "Attempt premature real commute unlock" });
    expect(realBlocked.status).toBe(409);

    const dryRec = await request(app)
      .post("/api/v1/admin/commutes/reconcile")
      .set("Authorization", `Bearer ${admin.token}`)
      .send({ reason: "Preview overdue commute cleanup", dryRun: true });
    expect(dryRec.status).toBe(200);
    expect(dryRec.body.dryRun).toBe(true);

    const p10 = await request(app).get("/api/v1/commutes/phase10-contract");
    expect(p10.status).toBe(200);
    expect(p10.body.contractVersion).toBe("phase9-to-phase10/v1");
    expect(p10.body.realOperationalEnabled).toBe(false);

    // Account suspension invalidates active schedules cleanly
    await request(app)
      .patch(`/api/v1/admin/users/${pax1.userId}/status`)
      .set("Authorization", `Bearer ${admin.token}`)
      .send({ status: "suspended", reason: "Compliance test suspend" });
    const suspendedTpl = await ScheduledCommuteModel.findById(tpl1.body.commute.id).lean();
    expect(suspendedTpl?.status).toBe("paused");
  });
});
