import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import {
  CommuteOccurrenceModel,
  DriverAvailabilityModel,
  DriverCurrentLocationModel,
  DriverOfferModel,
  DriverProfileModel,
  MetroStationModel,
  MobilityOperatorModel,
  NotificationModel,
  OperatorMembershipModel,
  PickupZoneModel,
  PoolingCapacityHoldModel,
  PoolingCapacityPoolModel,
  PoolingIntentModel,
  PoolingProposalModel,
  PositioningCommitmentModel,
  RideModel,
  RideParticipantModel,
  RideRequestModel,
  ScheduledCommuteModel,
  ServiceDisruptionModel,
  UserModel,
  VehicleModel,
} from "../src/models/index.js";
import { evaluateCorridorReachability, loadOrderedCorridorNodes } from "../src/modules/disruptions/corridorGraph.service.js";
import {
  AuthorizedFeedAdapter,
  validateAllowlistedHttpsUrl,
} from "../src/modules/disruptions/disruptionProviders.js";
import { ingestNormalizedDisruptionEvent } from "../src/modules/disruptions/disruptionIngestion.service.js";
import { ensureDefaultDisruptionSources } from "../src/modules/disruptions/disruptionPolicy.service.js";
import { getOrComputeCorridorForecasts } from "../src/modules/forecast/forecast.service.js";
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

async function seedCorridorStationsAndZones() {
  const idn = await MetroStationModel.create({
    stationCode: "IDN",
    canonicalName: "Indiranagar",
    line: "purple",
    corridorId: "purple-indiranagar-whitefield",
    corridorOrder: 1,
    isCorridorEndpoint: true,
    isLineTerminus: false,
    location: { type: "Point", coordinates: [77.638664, 12.978333] },
    coordinatePrecision: "osm_gtfs_station_centroid",
    operationalStatus: "operational",
    eastboundOffsetSecondsFromIdn: 0,
    westboundOffsetSecondsFromWhtm: 1957,
    sourceRef: "https://github.com/Vonter/bmrcl-gtfs",
    datasetVersion: "20261205",
    reviewState: "approved",
  });
  const byph = await MetroStationModel.create({
    stationCode: "BYPH",
    canonicalName: "Baiyappanahalli",
    line: "purple",
    corridorId: "purple-indiranagar-whitefield",
    corridorOrder: 3,
    isCorridorEndpoint: false,
    isLineTerminus: false,
    location: { type: "Point", coordinates: [77.65247, 12.99076] },
    coordinatePrecision: "osm_gtfs_station_centroid",
    operationalStatus: "operational",
    eastboundOffsetSecondsFromIdn: 210,
    westboundOffsetSecondsFromWhtm: 1740,
    sourceRef: "https://github.com/Vonter/bmrcl-gtfs",
    datasetVersion: "20261205",
    reviewState: "approved",
  });
  const kram = await MetroStationModel.create({
    stationCode: "KRAM",
    canonicalName: "Krishnarajapura",
    line: "purple",
    corridorId: "purple-indiranagar-whitefield",
    corridorOrder: 5,
    isCorridorEndpoint: false,
    isLineTerminus: false,
    location: { type: "Point", coordinates: [77.6775, 13.0] },
    coordinatePrecision: "osm_gtfs_station_centroid",
    operationalStatus: "operational",
    eastboundOffsetSecondsFromIdn: 420,
    westboundOffsetSecondsFromWhtm: 1500,
    sourceRef: "https://github.com/Vonter/bmrcl-gtfs",
    datasetVersion: "20261205",
    reviewState: "approved",
  });
  const kdhl = await MetroStationModel.create({
    stationCode: "KDHL",
    canonicalName: "Kundalahalli",
    line: "purple",
    corridorId: "purple-indiranagar-whitefield",
    corridorOrder: 10,
    isCorridorEndpoint: false,
    isLineTerminus: false,
    location: { type: "Point", coordinates: [77.71576, 12.97746] },
    coordinatePrecision: "osm_gtfs_station_centroid",
    operationalStatus: "operational",
    eastboundOffsetSecondsFromIdn: 1200,
    westboundOffsetSecondsFromWhtm: 750,
    sourceRef: "https://github.com/Vonter/bmrcl-gtfs",
    datasetVersion: "20261205",
    reviewState: "approved",
  });
  const hfch = await MetroStationModel.create({
    stationCode: "HFCH",
    canonicalName: "Hopefarm Channasandra",
    line: "purple",
    corridorId: "purple-indiranagar-whitefield",
    corridorOrder: 15,
    isCorridorEndpoint: false,
    isLineTerminus: false,
    location: { type: "Point", coordinates: [77.75409, 12.98793] },
    coordinatePrecision: "osm_gtfs_station_centroid",
    operationalStatus: "operational",
    eastboundOffsetSecondsFromIdn: 1750,
    westboundOffsetSecondsFromWhtm: 180,
    sourceRef: "https://github.com/Vonter/bmrcl-gtfs",
    datasetVersion: "20261205",
    reviewState: "approved",
  });
  const whtm = await MetroStationModel.create({
    stationCode: "WHTM",
    canonicalName: "Whitefield (Kadugodi)",
    line: "purple",
    corridorId: "purple-indiranagar-whitefield",
    corridorOrder: 16,
    isCorridorEndpoint: true,
    isLineTerminus: true,
    location: { type: "Point", coordinates: [77.75777, 12.99507] },
    coordinatePrecision: "osm_gtfs_station_centroid",
    operationalStatus: "operational",
    eastboundOffsetSecondsFromIdn: 1957,
    westboundOffsetSecondsFromWhtm: 0,
    sourceRef: "https://github.com/Vonter/bmrcl-gtfs",
    datasetVersion: "20261205",
    reviewState: "approved",
  });

  const makeZone = (st: typeof idn, code: string, name: string) =>
    PickupZoneModel.create({
      zoneCode: code,
      stationId: st._id,
      stationCode: st.stationCode,
      name,
      location: st.location,
      suggestedPickupType: "auto_bay",
      vehicleSuitability: ["auto_rickshaw"],
      reviewStatus: "candidate",
      operationalStatus: "candidate",
      capacity: null,
      provenance: "SCHEDULED",
      sourceRef: "https://github.com/Vonter/bmrcl-gtfs",
      datasetVersion: "20261205",
    });

  const [idnZone, byphZone, kramZone, kdhlZone, hfchZone, whtmZone] = await Promise.all([
    makeZone(idn, "IDN-PZ1", "Indiranagar Candidate Bay 1"),
    makeZone(byph, "BYPH-PZ1", "Baiyappanahalli Candidate Bay 1"),
    makeZone(kram, "KRAM-PZ1", "KR Puram Candidate Bay 1"),
    makeZone(kdhl, "KDHL-PZ1", "Kundalahalli Candidate Bay 1"),
    makeZone(hfch, "HFCH-PZ1", "Hopefarm Channasandra Candidate Bay 1"),
    makeZone(whtm, "WHTM-PZ1", "Whitefield Terminal Candidate Bay 1"),
  ]);

  return { idn, byph, kram, kdhl, hfch, whtm, idnZone, byphZone, kramZone, kdhlZone, hfchZone, whtmZone };
}

describe("Phase 10 Disruption-Aware Mobility, Safe Providers, Alternatives & Cross-Phase Integrations", () => {
  beforeAll(async () => {
    await connectTestDb();
  });

  beforeEach(async () => {
    await resetTestDb();
  });

  afterAll(async () => {
    await cleanupTestArtifacts();
  });

  it("enforces fail-closed provider security, unknown status, dedup, conflict detection & late-update resurrection guard", async () => {
    await seedCorridorStationsAndZones();
    const adminUser = await createSeededAdmin();
    const admin = await loginAs(adminUser.email, "AdminStrong#2026!");

    // 1. SSRF & allowlist URL rejection
    expect(
      validateAllowlistedHttpsUrl("http://127.0.0.1:5000/test", ["english.bmrc.co.in"])
    ).toBeNull();
    expect(
      validateAllowlistedHttpsUrl("https://169.254.169.254/latest", ["english.bmrc.co.in"])
    ).toBeNull();
    expect(
      validateAllowlistedHttpsUrl("https://english.bmrc.co.in/press-release", [
        "english.bmrc.co.in",
      ])?.hostname
    ).toBe("english.bmrc.co.in");

    // Disabled authorized feed yields disabled outcome & public overview stays 'unknown' (NEVER normal)
    const adapter = new AuthorizedFeedAdapter();
    const feedRes = await adapter.fetchDisruptions({});
    expect(feedRes.fetchOutcome).toBe("disabled");

    const pubOverview = await request(app).get("/api/v1/disruptions/overview");
    expect(pubOverview.status).toBe(200);
    expect(pubOverview.body.realFeedStatus.corridorKnowledgeStatus).toBe("unknown");
    expect(pubOverview.body.informationalRealNotices).toHaveLength(0);

    // 2. Admin manual REAL informational notice (kept strictly read-only, rejects unsafe evidenceUrl)
    const unsafeUrlRes = await request(app)
      .post("/api/v1/admin/disruptions/manual-notices")
      .set("Authorization", `Bearer ${admin.token}`)
      .send({
        dataMode: "REAL",
        incidentType: "delay",
        affectedStationCodes: ["BYPH"],
        title: "Unsafe test",
        summaryPlainText: "Should fail allowlist",
        evidenceUrl: "http://127.0.0.1/ssrf",
        effectiveStartUtc: new Date().toISOString(),
      });
    expect(unsafeUrlRes.status).toBe(400);
    expect(unsafeUrlRes.body.code).toBe("UNSAFE_EVIDENCE_URL");

    const now = new Date();
    const endLater = new Date(now.getTime() + 90 * 60_000);
    const manualRes = await request(app)
      .post("/api/v1/admin/disruptions/manual-notices")
      .set("Authorization", `Bearer ${admin.token}`)
      .send({
        dataMode: "REAL",
        incidentType: "partial_suspension",
        affectedStationCodes: ["BYPH", "KRAM"],
        title: "Reviewed BMRCL Press Notice <script>alert(1)</script>",
        summaryPlainText: "Published BMRCL advisory near Baiyappanahalli & KR Puram.",
        evidenceUrl: "https://english.bmrc.co.in/advisory/purple-1",
        effectiveStartUtc: now.toISOString(),
        effectiveEndUtc: endLater.toISOString(),
        publishImmediately: true,
      });
    expect(manualRes.status).toBe(201);
    expect(manualRes.body.disruption.title).not.toContain("<script>");
    expect(manualRes.body.disruption.dataMode).toBe("REAL");
    expect(manualRes.body.disruption.verificationStatus).toBe("reviewed_advisory");

    // Verify public overview separates REAL informational notice from SIMULATED
    const overviewAfter = await request(app).get("/api/v1/disruptions/overview");
    expect(overviewAfter.body.realFeedStatus.corridorKnowledgeStatus).toBe(
      "reported_advisory_present"
    );
    expect(overviewAfter.body.informationalRealNotices).toHaveLength(1);
    expect(overviewAfter.body.simulatedActiveDisruptions).toHaveLength(0);

    // 3. Dedup + Conflicting second source + Late resurrection prevention
    const sources = await ensureDefaultDisruptionSources();
    const partnerSrc = sources.find((s) => s.sourceKey === "bmrcl_authorized_feed")!;
    const conflictIngest = await ingestNormalizedDisruptionEvent({
      source: partnerSrc,
      dataMode: "REAL",
      provenance: "LIVE",
      initialLifecycleState: "pending_review",
      verificationStatus: "verified_official_notice",
      event: {
        upstreamEventId: "BMRCL-UP-9001",
        incidentType: "service_resumed",
        estimatedImpactLevel: "low",
        corridorId: "purple-indiranagar-whitefield",
        affectedStationCodes: ["BYPH"],
        affectedSegments: [],
        restrictedPickupZoneCodes: [],
        restrictedEntranceIds: [],
        title: "Contradictory Resumed Alert",
        summaryPlainText: "Feed says resumed while manual advisory says partial suspension.",
        confidenceExplanation: "Automated feed test.",
        publishedAtUtc: now,
        effectiveStartUtc: now,
        effectiveEndUtc: endLater,
      },
    });
    expect(conflictIngest.action).toBe("created");
    expect(conflictIngest.conflictDetected).toBe(true);

    // Publishing conflicted notice without resolveConflict=true is rejected (409)
    const blockedPub = await request(app)
      .post(`/api/v1/admin/disruptions/${conflictIngest.disruption._id}/transition`)
      .set("Authorization", `Bearer ${admin.token}`)
      .send({ targetState: "published", reviewNote: "Try publishing conflicted event" });
    expect(blockedPub.status).toBe(409);
    expect(blockedPub.body.code).toBe("DISRUPTION_CONFLICT_UNRESOLVED");

    // Resolve the upstream notice then replay same upstreamEventId -> resurrection blocked
    await request(app)
      .post(`/api/v1/admin/disruptions/${conflictIngest.disruption._id}/transition`)
      .set("Authorization", `Bearer ${admin.token}`)
      .send({
        targetState: "published",
        resolveConflict: true,
        reviewNote: "Verified resolution",
      });
    await request(app)
      .post(`/api/v1/admin/disruptions/${conflictIngest.disruption._id}/transition`)
      .set("Authorization", `Bearer ${admin.token}`)
      .send({ targetState: "resolved", reviewNote: "Confirmed normal" });

    const replayLate = await ingestNormalizedDisruptionEvent({
      source: partnerSrc,
      dataMode: "REAL",
      provenance: "LIVE",
      initialLifecycleState: "pending_review",
      verificationStatus: "verified_official_notice",
      event: {
        upstreamEventId: "BMRCL-UP-9001",
        incidentType: "station_closed",
        estimatedImpactLevel: "critical",
        corridorId: "purple-indiranagar-whitefield",
        affectedStationCodes: ["BYPH"],
        affectedSegments: [],
        restrictedPickupZoneCodes: [],
        restrictedEntranceIds: [],
        title: "Late Stale Replay",
        summaryPlainText: "Should not resurrect resolved notice silently.",
        confidenceExplanation: "Automated replay test.",
        publishedAtUtc: now,
        effectiveStartUtc: now,
        effectiveEndUtc: endLater,
      },
    });
    expect(replayLate.action).toBe("resurrection_blocked");
    const dbCheck = await ServiceDisruptionModel.findById(conflictIngest.disruption._id).lean();
    expect(dbCheck?.lifecycleState).toBe("resolved");
  }, 20_000);

  it("computes Purple Line reachability, bounded explainable alternatives (<=8), stale quote 409 & locked REAL gate", async () => {
    await seedCorridorStationsAndZones();
    const adminUser = await createSeededAdmin();
    const admin = await loginAs(adminUser.email, "AdminStrong#2026!");

    const passEmail = "pass-alt@metropulse.local";
    const passPwd = await hashPassword("PassStrong#2026!");
    await UserModel.create({
      fullName: "Passenger Alt Tester",
      email: passEmail,
      normalizedEmail: passEmail,
      passwordHash: passPwd,
      role: "passenger",
      status: "active",
      emailVerified: true,
      preferredLanguage: "en",
    });
    const passenger = await loginAs(passEmail, "PassStrong#2026!");

    // Publish simulated WHTM closure + KDHL zone restriction
    const simRes = await request(app)
      .post("/api/v1/admin/disruptions/simulate")
      .set("Authorization", `Bearer ${admin.token}`)
      .send({
        scenarioKeys: ["sim_station_closed_whtm", "sim_zone_restricted_kdhl"],
        publishImmediately: true,
      });
    expect(simRes.status).toBe(201);
    expect(simRes.body.results).toHaveLength(2);

    // Check canonical Purple Line corridor reachability
    const nodes = await loadOrderedCorridorNodes();
    const reach = evaluateCorridorReachability({
      nodes,
      originStationCode: "IDN",
      closedStationCodes: new Set(["WHTM"]),
      closedSegments: [],
    });
    expect(reach.westwardContinuationUncertain).toBe(true);
    expect(reach.disconnectedStationCodes).toContain("WHTM");

    // REAL operational alternatives must stay empty & locked
    const realAltRes = await request(app)
      .post("/api/v1/disruptions/alternatives")
      .set("Authorization", `Bearer ${passenger.token}`)
      .send({
        dataMode: "REAL",
        stationCode: "WHTM",
        pickupZoneCode: "WHTM-PZ1",
        destinationLat: 12.9866,
        destinationLng: 77.7367,
        destinationDisplayArea: "ITPL Main Gate",
      });
    expect(realAltRes.status).toBe(201);
    expect(realAltRes.body.alternative.options).toHaveLength(0);
    expect(realAltRes.body.realOperationalGate.allowed).toBe(false);

    // SIMULATED alternatives from WHTM exclude closed WHTM & restricted KDHL-PZ1, <= 8 options
    const simAltRes = await request(app)
      .post("/api/v1/disruptions/alternatives")
      .set("Authorization", `Bearer ${passenger.token}`)
      .send({
        dataMode: "SIMULATED",
        stationCode: "WHTM",
        pickupZoneCode: "WHTM-PZ1",
        destinationLat: 12.9866,
        destinationLng: 77.7367,
        destinationDisplayArea: "ITPL Main Gate",
      });
    expect(simAltRes.status).toBe(201);
    const opts = simAltRes.body.alternative.options as Array<{
      rank: number;
      candidateStationCode: string;
      candidateZoneCode: string;
      quoteHash: string;
      fareProvenance: string;
      distanceBasis: string;
    }>;
    expect(opts.length).toBeGreaterThan(0);
    expect(opts.length).toBeLessThanOrEqual(8);
    expect(opts.some((o) => o.candidateStationCode === "WHTM")).toBe(false);
    expect(opts.some((o) => o.candidateZoneCode === "KDHL-PZ1")).toBe(false);
    expect(opts[0].fareProvenance).toContain("zero_disruption_surcharge");
    expect(simAltRes.body.alternative.reviewOnly).toBe(true);
    expect(simAltRes.body.alternative.waitEstimateAvailable).toBe(false);

    // Reverse destination_to_station returns planning-only notice & cannot confirm dispatch
    const reverseRes = await request(app)
      .post("/api/v1/disruptions/alternatives")
      .set("Authorization", `Bearer ${passenger.token}`)
      .send({
        dataMode: "SIMULATED",
        stationCode: "WHTM",
        direction: "destination_to_station",
      });
    expect(reverseRes.status).toBe(201);
    const revOpt = reverseRes.body.alternative.options[0];
    const revSelect = await request(app)
      .post(`/api/v1/disruptions/alternatives/${reverseRes.body.alternative._id}/select`)
      .set("Authorization", `Bearer ${passenger.token}`)
      .send({ selectedRank: revOpt.rank, expectedQuoteHash: revOpt.quoteHash });
    expect(revSelect.status).toBe(422);
    expect(revSelect.body.code).toBe("REVERSE_DIRECTION_DISPATCH_UNSUPPORTED");

    // Selecting rank 1 while digest is fresh succeeds; mutating disruption stale-locks selection (409)
    const staleAltRes = await request(app)
      .post("/api/v1/disruptions/alternatives")
      .set("Authorization", `Bearer ${passenger.token}`)
      .send({
        dataMode: "SIMULATED",
        stationCode: "WHTM",
        pickupZoneCode: "WHTM-PZ1",
        destinationLat: 12.9866,
        destinationLng: 77.7367,
      });
    const staleOpt = staleAltRes.body.alternative.options[0];

    await request(app)
      .post("/api/v1/admin/disruptions/simulate")
      .set("Authorization", `Bearer ${admin.token}`)
      .send({ scenarioKeys: ["sim_segment_byph_kram"], publishImmediately: true });

    const staleConfirm = await request(app)
      .post(`/api/v1/disruptions/alternatives/${staleAltRes.body.alternative._id}/select`)
      .set("Authorization", `Bearer ${passenger.token}`)
      .send({ selectedRank: staleOpt.rank, expectedQuoteHash: staleOpt.quoteHash });
    expect(staleConfirm.status).toBe(409);
    expect(staleConfirm.body.code).toBe("DISRUPTION_ASSESSMENT_STALE");
  }, 20_000);

  it("safely propagates impacts across Phases 5-9, keeps boarded rides untouched, and enforces Phase 11 & REAL policy locks", async () => {
    const stations = await seedCorridorStationsAndZones();
    const adminUser = await createSeededAdmin();
    const admin = await loginAs(adminUser.email, "AdminStrong#2026!");

    const pwd = await hashPassword("RoleStrong#2026!");
    const [passUser, drvUser, opUser, otherOpUser] = await UserModel.create([
      {
        fullName: "Passenger Flow",
        email: "pass-flow@metropulse.local",
        normalizedEmail: "pass-flow@metropulse.local",
        passwordHash: pwd,
        role: "passenger",
        status: "active",
        emailVerified: true,
      },
      {
        fullName: "Driver Verified",
        email: "drv-flow@metropulse.local",
        normalizedEmail: "drv-flow@metropulse.local",
        passwordHash: pwd,
        role: "driver",
        status: "active",
        emailVerified: true,
      },
      {
        fullName: "Operator Alpha",
        email: "op-alpha@metropulse.local",
        normalizedEmail: "op-alpha@metropulse.local",
        passwordHash: pwd,
        role: "operator",
        status: "active",
        emailVerified: true,
      },
      {
        fullName: "Operator Beta",
        email: "op-beta@metropulse.local",
        normalizedEmail: "op-beta@metropulse.local",
        passwordHash: pwd,
        role: "operator",
        status: "active",
        emailVerified: true,
      },
    ]);

    const opAlpha = await MobilityOperatorModel.create({
      organizationCode: "alpha-shuttles",
      organizationName: "Alpha Shuttles",
      ownerUserId: opUser._id,
      operatorCategory: "shuttle_fleet",
      contactEmail: "alpha@op.local",
      contactPhone: "+919000000101",
      operatingRegions: ["purple-indiranagar-whitefield"],
      verificationStatus: "approved",
      operationalStatus: "active",
    });
    const opBeta = await MobilityOperatorModel.create({
      organizationCode: "beta-shuttles",
      organizationName: "Beta Shuttles",
      ownerUserId: otherOpUser._id,
      operatorCategory: "shuttle_fleet",
      contactEmail: "beta@op.local",
      contactPhone: "+919000000102",
      operatingRegions: ["purple-indiranagar-whitefield"],
      verificationStatus: "approved",
      operationalStatus: "active",
    });
    await OperatorMembershipModel.create([
      {
        operatorId: opAlpha._id,
        userId: opUser._id,
        membershipRole: "owner",
        status: "active",
      },
      {
        operatorId: opBeta._id,
        userId: otherOpUser._id,
        membershipRole: "owner",
        status: "active",
      },
    ]);

    const drvProfile = await DriverProfileModel.create({
      userId: drvUser._id,
      driverCategory: "auto_rickshaw",
      verificationStatus: "approved",
      availabilityStatus: "en_route",
      operatorId: opAlpha._id,
      preferredStations: ["KRAM"],
      preferredZones: ["KRAM-PZ1"],
    });
    const vehicle = await VehicleModel.create({
      ownerUserId: drvUser._id,
      assignedDriverProfileId: drvProfile._id,
      operatorId: opAlpha._id,
      vehicleCategory: "auto_rickshaw",
      registrationNumber: "KA03AB1010",
      seatingCapacity: 3,
      verificationStatus: "approved",
      operationalStatus: "active",
    });
    drvProfile.activeVehicleId = vehicle._id;
    await drvProfile.save();

    const now = new Date();
    const future2h = new Date(now.getTime() + 120 * 60_000);
    await DriverAvailabilityModel.create({
      driverProfileId: drvProfile._id,
      userId: drvUser._id,
      activeVehicleId: vehicle._id,
      status: "repositioning",
      dataMode: "SIMULATED",
      declaredAvailableSeats: 3,
      locationConsentGranted: true,
      lastHeartbeatUtc: now,
      expiresAtUtc: future2h,
    });
    await DriverCurrentLocationModel.create({
      driverProfileId: drvProfile._id,
      userId: drvUser._id,
      location: { type: "Point", coordinates: [77.6775, 13.0] },
      source: "manual_fallback",
      manualStationCode: "KRAM",
      capturedAtUtc: now,
      receivedAtUtc: now,
      isUncertain: false,
      expiresAtUtc: future2h,
    });
    const commitment = await PositioningCommitmentModel.create({
      driverProfileId: drvProfile._id,
      userId: drvUser._id,
      recommendationId: opAlpha._id, // dummy ObjectId reference for fixture
      stationId: stations.kram._id,
      stationCode: "KRAM",
      zoneId: stations.kramZone._id,
      zoneCode: "KRAM-PZ1",
      horizonMinutes: 15,
      dataMode: "SIMULATED",
      status: "active",
      active: true,
      allocatedSeats: 3,
      acceptedAtUtc: now,
      expiresAtUtc: future2h,
      cooldownUntilUtc: new Date(now.getTime() + 480_000),
      version: 1,
    });

    // Pending Phase 7 Proposal & Hold at KDHL-PZ1
    const intent = await PoolingIntentModel.create({
      passengerUserId: passUser._id,
      dataMode: "SIMULATED",
      corridorId: "purple-indiranagar-whitefield",
      pickupStationId: stations.kdhl._id,
      pickupStationCode: "KDHL",
      pickupZoneId: stations.kdhlZone._id,
      pickupZoneCode: "KDHL-PZ1",
      pickupPoint: stations.kdhlZone.location,
      destinationPoint: { type: "Point", coordinates: [77.7367, 12.9866] },
      destinationDisplayArea: "ITPL Cluster",
      partySize: 1,
      requestedDepartureUtc: new Date(now.getTime() + 20 * 60_000),
      departureFlexMinutes: 10,
      maxExtraDetourMinutes: 15,
      maxExtraDetourMeters: 2500,
      sharingOptIn: true,
      soloBaselineEstimate: {
        totalPaise: 6000,
        distanceMeters: 3000,
        durationMinutes: 10,
        provenance: "SIMULATED",
        unavailableReason: null,
      },
      state: "proposed",
      active: true,
      intentVersion: 1,
      expiresAtUtc: future2h,
    });
    const pool = await PoolingCapacityPoolModel.create({
      poolKey: "KDHL-PZ1:2026-12-09T15:00",
      pickupZoneId: stations.kdhlZone._id,
      pickupZoneCode: "KDHL-PZ1",
      dataMode: "SIMULATED",
      activeReservedSeats: 1,
      version: 1,
    });
    const proposal = await PoolingProposalModel.create({
      proposalCode: "POOL-SIM-TEST1",
      dataMode: "SIMULATED",
      corridorId: "purple-indiranagar-whitefield",
      pickupStationId: stations.kdhl._id,
      pickupStationCode: "KDHL",
      pickupZoneId: stations.kdhlZone._id,
      pickupZoneCode: "KDHL-PZ1",
      pickupZoneReviewStatus: "candidate",
      pickupZoneOperationalStatus: "candidate",
      isSimulatedZoneFallback: true,
      requiredSeats: 1,
      vehicleCategory: "auto_rickshaw",
      assumedVehicleCapacity: 3,
      compatibilityScore: 85,
      scoreBreakdown: {
        routeOverlapComponent: 25,
        detourEfficiencyComponent: 20,
        timeAlignmentComponent: 20,
        directionAlignmentComponent: 10,
        seatUtilizationComponent: 10,
      },
      reasonCodes: ["HIGH_OVERLAP"],
      participants: [
        {
          intentId: intent._id,
          passengerUserId: passUser._id,
          intentVersionAtQuote: 1,
          partySize: 1,
          coarseDestinationLabel: "ITPL Cluster",
          soloDistanceMeters: 3000,
          soloDurationMinutes: 10,
          inVehicleDistanceMeters: 3000,
          inVehicleDurationMinutes: 10,
          additionalDistanceMeters: 0,
          additionalDurationMinutes: 0,
          pickupDelayMinutes: 0,
          soloEstimatedPaise: 6000,
          sharedEstimatedPaise: 4500,
          perSeatPaise: 4500,
          estimatedSavingsPaise: 1500,
          savingsAvailable: true,
          consentStatus: "pending",
        },
      ],
      routeSummary: {
        totalDistanceMeters: 3000,
        totalDurationMinutes: 10,
        segmentOccupancyMaxSeats: 1,
        routingProviderId: "synthetic_corridor",
        routingProvenance: "SIMULATED",
        routingDisclaimer: "Simulated",
        stops: [
          {
            stopIndex: 0,
            action: "pickup",
            intentRefIndex: 0,
            displayLabel: "KDHL-PZ1",
            distanceFromPrevMeters: 0,
            onboardSeatsAfter: 1,
          },
        ],
      },
      fareSummary: {
        currency: "INR",
        totalGroupPaise: 4500,
        sumParticipantPaise: 4500,
        farePolicyVersionTag: "fare-policy-sim-v1.0",
        attributionMethod: "segment_seat_proportional",
        quoteHash: "testhash12345678",
        provenance: "SIMULATED",
        isFictionalSimulationTariff: true,
      },
      poolingPolicyVersionTag: "pooling-policy-sim-v1.0",
      consentDeadlineUtc: future2h,
      state: "pending_consent",
      active: true,
      quoteVersion: 1,
    });
    await PoolingCapacityHoldModel.create({
      poolKey: pool.poolKey,
      proposalId: proposal._id,
      pickupZoneId: stations.kdhlZone._id,
      pickupZoneCode: "KDHL-PZ1",
      dataMode: "SIMULATED",
      seatsReserved: 1,
      intentIds: [intent._id],
      status: "committed",
      active: true,
      expiresAtUtc: future2h,
      version: 1,
    });

    // Active Boarded Phase 8 Ride at BYPH (MUST NEVER BE AUTO-STOPPED / CANCELLED / UNBOARDED)
    const boardedReq = await RideRequestModel.create({
      requestCode: "RREQ-SIM-BOARDED",
      dataMode: "SIMULATED",
      requestType: "individual",
      initiatorUserId: passUser._id,
      corridorId: "purple-indiranagar-whitefield",
      pickupStationId: stations.byph._id,
      pickupStationCode: "BYPH",
      pickupZoneId: stations.byphZone._id,
      pickupZoneCode: "BYPH-PZ1",
      pickupZoneReviewStatus: "candidate",
      pickupZoneOperationalStatus: "candidate",
      isSimulatedZoneFallback: true,
      requiredSeats: 1,
      vehicleCategory: "auto_rickshaw",
      requestedDepartureUtc: now,
      simulationConsentGranted: true,
      fareSnapshot: {
        currency: "INR",
        totalEstimatedPaise: 4500,
        farePolicyVersionTag: "fare-policy-sim-v1.0",
        quoteHash: "qhash-boarded",
        provenance: "SIMULATED",
        isFictionalSimulationTariff: true,
        routingProviderId: "synthetic_corridor",
        routingProvenance: "SIMULATED",
        routingDisclaimer: "Simulated",
        totalDistanceMeters: 2500,
        totalDurationMinutes: 8,
        itineraryStops: [
          {
            stopIndex: 0,
            action: "pickup",
            passengerUserId: passUser._id,
            displayLabel: "BYPH-PZ1",
            distanceFromPrevMeters: 0,
            onboardSeatsAfter: 1,
          },
        ],
      },
      participants: [
        {
          passengerUserId: passUser._id,
          partySize: 1,
          dropoffPoint: { type: "Point", coordinates: [77.6612, 12.9806] },
          coarseDestinationLabel: "Bagmane Gate",
          soloEstimatedPaise: 4500,
          acceptedSharePaise: 4500,
          dispatchConsentGranted: true,
        },
      ],
      status: "assigned",
      active: false,
      version: 2,
      expiresAtUtc: future2h,
    });
    const boardedRide = await RideModel.create({
      rideCode: "RIDE-SIM-BOARDED",
      rideRequestId: boardedReq._id,
      dataMode: "SIMULATED",
      rideType: "solo",
      corridorId: "purple-indiranagar-whitefield",
      pickupStationId: stations.byph._id,
      pickupStationCode: "BYPH",
      pickupZoneId: stations.byphZone._id,
      pickupZoneCode: "BYPH-PZ1",
      pickupZoneReviewStatus: "candidate",
      pickupZoneOperationalStatus: "candidate",
      isSimulatedZoneFallback: true,
      driverProfileId: drvProfile._id,
      driverUserId: drvUser._id,
      vehicleId: vehicle._id,
      driverDisplayName: "Driver Verified",
      vehicleRegistrationDisplay: "KA03AB1010",
      vehicleSeatingCapacity: 3,
      vehicleCategory: "auto_rickshaw",
      requiredSeats: 1,
      status: "in_progress",
      active: true,
      aggregateVersion: 3,
      assignedAtUtc: now,
      startedAtUtc: now,
      totalEstimatedFarePaise: 4500,
      currency: "INR",
      farePolicyVersionTag: "fare-policy-sim-v1.0",
      quoteHash: "qhash-boarded",
      isFictionalSimulationTariff: true,
      routingProviderId: "synthetic_corridor",
      routingProvenance: "SIMULATED",
      routingDisclaimer: "Simulated",
      totalDistanceMeters: 2500,
      totalDurationMinutes: 8,
      itineraryStops: boardedReq.fareSnapshot.itineraryStops.map((s) => ({
        ...s,
        status: "reached",
        reachedAtUtc: now,
      })),
    });
    await RideParticipantModel.create({
      rideId: boardedRide._id,
      rideRequestId: boardedReq._id,
      passengerUserId: passUser._id,
      dataMode: "SIMULATED",
      partySize: 1,
      coarseDestinationLabel: "Bagmane Gate",
      dropoffPoint: { type: "Point", coordinates: [77.6612, 12.9806] },
      dropoffStopIndex: 1,
      estimatedFarePaise: 4500,
      soloComparablePaise: 4500,
      status: "boarded",
      active: true,
      confirmedAtUtc: now,
      boardedAtUtc: now,
    });

    // Pending Phase 8 DriverOffer at KDHL-PZ1
    const pendingOfferReq = await RideRequestModel.create({
      requestCode: "RREQ-SIM-PENDING",
      dataMode: "SIMULATED",
      requestType: "individual",
      initiatorUserId: passUser._id,
      corridorId: "purple-indiranagar-whitefield",
      pickupStationId: stations.kdhl._id,
      pickupStationCode: "KDHL",
      pickupZoneId: stations.kdhlZone._id,
      pickupZoneCode: "KDHL-PZ1",
      pickupZoneReviewStatus: "candidate",
      pickupZoneOperationalStatus: "candidate",
      isSimulatedZoneFallback: true,
      requiredSeats: 1,
      vehicleCategory: "auto_rickshaw",
      requestedDepartureUtc: now,
      simulationConsentGranted: true,
      fareSnapshot: boardedReq.fareSnapshot,
      participants: [
        {
          passengerUserId: passUser._id,
          partySize: 1,
          dropoffPoint: { type: "Point", coordinates: [77.7367, 12.9866] },
          coarseDestinationLabel: "ITPL Cluster",
          soloEstimatedPaise: 4500,
          acceptedSharePaise: 4500,
          dispatchConsentGranted: true,
        },
      ],
      status: "offer_pending",
      active: true,
      version: 1,
      expiresAtUtc: future2h,
    });
    const pendingOffer = await DriverOfferModel.create({
      offerCode: "OFR-SIM-KDHL",
      rideRequestId: pendingOfferReq._id,
      driverProfileId: drvProfile._id,
      driverUserId: drvUser._id,
      vehicleId: vehicle._id,
      dataMode: "SIMULATED",
      pickupStationCode: "KDHL",
      pickupZoneCode: "KDHL-PZ1",
      requiredSeats: 1,
      roundNumber: 1,
      score: 80,
      scoreBreakdown: {
        proximityComponent: 30,
        seatFitComponent: 25,
        commitmentAlignmentComponent: 25,
      },
      straightLineDistanceMeters: 500,
      status: "pending",
      active: true,
      expiresAtUtc: future2h,
    });

    // Consented pre-handoff Phase 9 CommuteOccurrence at KDHL-PZ1
    const schedTemplate = await ScheduledCommuteModel.create({
      commuteCode: "CMT-SIM-TEST1",
      passengerUserId: passUser._id,
      nickname: "Office Morning",
      corridorId: "purple-indiranagar-whitefield",
      legLabel: "morning",
      direction: "station_to_destination",
      dispatchSupported: true,
      dataMode: "SIMULATED",
      timezone: "Asia/Kolkata",
      startDateLocal: "2026-12-09",
      endDateLocal: "2026-12-20",
      weekdays: [1, 2, 3, 4, 5],
      localTimeHHMM: "09:00",
      departureFlexMinutes: 15,
      maxExtraDetourMinutes: 15,
      maxExtraDetourMeters: 2500,
      stationId: stations.kdhl._id,
      stationCode: "KDHL",
      pickupZoneId: stations.kdhlZone._id,
      pickupZoneCode: "KDHL-PZ1",
      destinationPoint: { type: "Point", coordinates: [77.7367, 12.9866] },
      destinationDisplayArea: "ITPL Cluster",
      partySize: 1,
      ridePreference: "either",
      planningConsentGranted: true,
      planningConsentedAtUtc: now,
      policyVersionTag: "commute-policy-sim-v1.0",
      status: "active",
    });
    const occ = await CommuteOccurrenceModel.create({
      occurrenceCode: "OCC-SIM-KDHL1",
      occurrenceKey: "CMT-SIM-TEST1:2026-12-09:0900",
      scheduledCommuteId: schedTemplate._id,
      templateVersionGenerated: 1,
      passengerUserId: passUser._id,
      legLabel: "morning",
      direction: "station_to_destination",
      dispatchSupported: true,
      dataMode: "SIMULATED",
      timezone: "Asia/Kolkata",
      localDate: "2026-12-09",
      serviceDateIst: "2026-12-09",
      localTimeHHMM: "09:00",
      desiredDepartureUtc: new Date(now.getTime() + 45 * 60_000),
      windowStartUtc: new Date(now.getTime() + 30 * 60_000),
      windowEndUtc: new Date(now.getTime() + 60 * 60_000),
      matchWindowOpensUtc: now,
      dispatchWindowOpensUtc: now,
      expiresAtUtc: future2h,
      corridorId: "purple-indiranagar-whitefield",
      stationId: stations.kdhl._id,
      stationCode: "KDHL",
      pickupZoneId: stations.kdhlZone._id,
      pickupZoneCode: "KDHL-PZ1",
      destinationPoint: { type: "Point", coordinates: [77.7367, 12.9866] },
      destinationDisplayArea: "ITPL Cluster",
      partySize: 1,
      ridePreference: "either",
      maxExtraDetourMinutes: 15,
      maxExtraDetourMeters: 2500,
      reminderEventKey: "rem-occ-kdhl1",
      handoffIdempotencyKey: "occ-kdhl1-handoff",
      status: "consented",
      perOccurrenceConsentGranted: true,
      consentedQuoteHash: "qhash-occ",
      active: true,
      version: 1,
    });

    // Trigger both simulated disruptions & reconcile
    await request(app)
      .post("/api/v1/admin/disruptions/simulate")
      .set("Authorization", `Bearer ${admin.token}`)
      .send({
        scenarioKeys: ["sim_segment_byph_kram", "sim_zone_restricted_kdhl"],
        publishImmediately: true,
      });

    const reconcileRes = await request(app)
      .post("/api/v1/admin/disruptions/reconcile")
      .set("Authorization", `Bearer ${admin.token}`)
      .send({});
    expect(reconcileRes.status).toBe(200);
    expect(reconcileRes.body.summary.acquiredLease).toBe(true);
    expect(reconcileRes.body.summary.propagation.poolingProposalsSuperseded).toBe(1);
    expect(reconcileRes.body.summary.propagation.rideOffersInvalidated).toBe(1);
    expect(reconcileRes.body.summary.propagation.boardedRidesProtectedCount).toBe(1);
    expect(reconcileRes.body.summary.propagation.commuteOccurrencesFlagged).toBe(1);

    // 1. Verify Phase 7 proposal superseded & hold released cleanly
    const updatedPool = await PoolingCapacityPoolModel.findById(pool._id).lean();
    expect(updatedPool?.activeReservedSeats).toBe(0);

    // New intent on restricted KDHL-PZ1 is blocked cleanly (409)
    const passenger = await loginAs("pass-flow@metropulse.local", "RoleStrong#2026!");
    const blockedIntentRes = await request(app)
      .post("/api/v1/pooling/intents")
      .set("Authorization", `Bearer ${passenger.token}`)
      .send({
        pickupStationCode: "KDHL",
        pickupZoneCode: "KDHL-PZ1",
        destinationLat: 12.9866,
        destinationLng: 77.7367,
        destinationDisplayArea: "ITPL",
        partySize: 1,
        requestedDepartureUtc: new Date(now.getTime() + 15 * 60_000).toISOString(),
        sharingOptIn: true,
      });
    expect(blockedIntentRes.status).toBe(409);
    expect(blockedIntentRes.body.code).toBe("DISRUPTION_PICKUP_BLOCKED");

    // 2. Verify Phase 8 boarded ride stayed untouched! Only informational notification emitted
    const rideAfter = await RideModel.findById(boardedRide._id).lean();
    const partAfter = await RideParticipantModel.findOne({ rideId: boardedRide._id }).lean();
    expect(rideAfter?.status).toBe("in_progress");
    expect(partAfter?.status).toBe("boarded");
    const offerAfter = await DriverOfferModel.findById(pendingOffer._id).lean();
    expect(offerAfter?.status).toBe("expired");
    const notifCount = await NotificationModel.countDocuments({
      category: "disruption",
      dataMode: "SIMULATED",
    });
    expect(notifCount).toBeGreaterThanOrEqual(4);

    // 3. Verify Phase 9 consented occurrence reverted for fresh review
    const occAfter = await CommuteOccurrenceModel.findById(occ._id).lean();
    expect(occAfter?.status).toBe("review_available");
    expect(occAfter?.perOccurrenceConsentGranted).toBe(false);
    expect(occAfter?.lastErrorCode).toBe("DISRUPTION_RE_REVIEW_REQUIRED");

    // 4. Verify Phase 6 penalty-free cancel & driver advisories
    const driver = await loginAs("drv-flow@metropulse.local", "RoleStrong#2026!");
    const advRes = await request(app)
      .get("/api/v1/drivers/me/disruption-advisories")
      .set("Authorization", `Bearer ${driver.token}`);
    expect(advRes.status).toBe(200);
    expect(advRes.body.activeCommitmentAdvisory.penaltyFreeCancelAvailable).toBe(true);

    const cancelComm = await request(app)
      .post(`/api/v1/positioning/me/commitments/${commitment._id}/cancel`)
      .set("Authorization", `Bearer ${driver.token}`)
      .send({ reason: "Blocked by SIM_PURPLE_BYPH_KRAM" });
    expect(cancelComm.status).toBe(200);
    const commAfter = await PositioningCommitmentModel.findById(commitment._id).lean();
    expect(commAfter?.cooldownUntilUtc.getTime()).toBeLessThanOrEqual(Date.now() + 2000);

    // 5. Verify Operator org isolation & Passenger-free data
    const operator = await loginAs("op-alpha@metropulse.local", "RoleStrong#2026!");
    const alphaOverview = await request(app)
      .get(`/api/v1/operators/${opAlpha._id}/disruptions/overview`)
      .set("Authorization", `Bearer ${operator.token}`);
    expect(alphaOverview.status).toBe(200);
    const forbiddenOverview = await request(app)
      .get(`/api/v1/operators/${opBeta._id}/disruptions/overview`)
      .set("Authorization", `Bearer ${operator.token}`);
    expect(forbiddenOverview.status).toBe(403);

    // 6. Verify Phase 5 forecast call handles graceful unavailable ML or active disruption context safely
    const forecastSafe = await getOrComputeCorridorForecasts({
      corridorId: "purple-indiranagar-whitefield",
      horizons: [15],
      nowUtc: now,
      allowStale: false,
    });
    expect(forecastSafe.forecasts.length).toBeGreaterThan(0);

    // 7. Verify Phase 11 contract & locked REAL policy update
    const phase11Res = await request(app).get("/api/v1/disruptions/phase11-contract");
    expect(phase11Res.status).toBe(200);
    expect(phase11Res.body.contractVersion).toBe("phase10-to-phase11/v1");
    expect(phase11Res.body.realOperationalEnabled).toBe(false);

    const unlockFail = await request(app)
      .patch("/api/v1/admin/disruptions/policies")
      .set("Authorization", `Bearer ${admin.token}`)
      .send({ allowRealOperational: true });
    expect(unlockFail.status).toBe(409);
    expect(unlockFail.body.code).toBe("DISRUPTION_REAL_MODE_LOCKED");
  }, 20_000);
});
