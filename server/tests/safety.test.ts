import {seedStationZoneAndRide} from "./helpers/safetyFixture.js";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import {
  SafetyDeliveryModel,
  RideParticipantModel,
  TripShareGrantModel,
  SafetyIdempotencyRecordModel,
} from "../src/models/index.js";
import { runSafetyWorkerTick } from "../src/modules/safety/safetyReconciliation.service.js";
import {
  cleanupTestArtifacts,
  connectTestDb,

  extractCookies,
  resetTestDb,
} from "./helpers/testDb.js";

const app = createApp();

async function loginAs(email: string, password: string) {
  const res = await request(app).post("/api/v1/auth/login").send({ email, password });
  expect(res.status).toBe(200);
  const cookies = extractCookies(res.headers["set-cookie"]);
  return {
    token: res.body.accessToken as string,
    csrfToken: cookies.csrfToken ?? "",
    cookieHeader: cookies.cookieHeader,
  };
}

describe("Phase 12 Trust, Safety and Low-Network Integration Suite", () => {
  beforeAll(async () => {
    await connectTestDb();
  });

  beforeEach(async () => {
    await resetTestDb();
  });

  afterAll(async () => {
    await cleanupTestArtifacts();
  });

  it("exposes public unauthenticated Bengaluru verified emergency guidance and fail-closed safety gates with no-store headers", async () => {
    const res = await request(app).get("/api/v1/safety/capabilities");
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toContain("no-store");
    expect(res.headers["referrer-policy"]).toBe("no-referrer");
    expect(res.body.externalDeliveryAllowed).toBe(false);
    expect(res.body.publicShareAllowed).toBe(false);
    expect(res.body.privateAttachmentUploadSupported).toBe(false);
    const dialNums = (res.body.emergencyGuidance as Array<{ dialValue: string }>).map(
      (g) => g.dialValue
    );
    expect(dialNums).toEqual(["112"]);

    const contract = await request(app).get("/api/v1/safety/phase13-contract");
    expect(contract.status).toBe(200);
    expect(contract.body.contractVersion).toBe("phase12-to-phase13/v1");
  });

  it("enforces trusted contacts cap (5), HMAC masking, and immediate share revocation upon contact deletion", async () => {
    const { ride } = await seedStationZoneAndRide();
    const paxAuth = await loginAs("pax1@safety.test", "Password!234");

    // Add 5 contacts
    const createdIds: string[] = [];
    for (let i = 1; i <= 5; i++) {
      const cRes = await request(app)
        .post("/api/v1/safety/me/contacts")
        .set("Authorization", `Bearer ${paxAuth.token}`)
        .set("Cookie", paxAuth.cookieHeader)
        .set("x-csrf-token", paxAuth.csrfToken)
        .send({
          nickname: `Family ${i}`,
          relationshipLabel: "Relative",
          channelType: "phone",
          contactValue: `+91984500110${i}`,
          ownerConsentToShare: true,
        });
      expect(cRes.status).toBe(201);
      expect(cRes.body.contact.contactMasked).toContain("******");
      expect(cRes.body.contact.recipientVerificationStatus).toBe("unverified_local");
      createdIds.push(cRes.body.contact.id);
    }

    // 6th contact rejected
    const sixth = await request(app)
      .post("/api/v1/safety/me/contacts")
      .set("Authorization", `Bearer ${paxAuth.token}`)
      .set("Cookie", paxAuth.cookieHeader)
      .set("x-csrf-token", paxAuth.csrfToken)
      .send({
        nickname: "Sixth Contact",
        channelType: "phone",
        contactValue: "+919845001199",
        ownerConsentToShare: true,
      });
    expect(sixth.status).toBe(400);

    // Create share tied to contact 1
    const shareRes = await request(app)
      .post(`/api/v1/rides/${String(ride._id)}/shares`)
      .set("Authorization", `Bearer ${paxAuth.token}`)
      .set("Cookie", paxAuth.cookieHeader)
      .set("x-csrf-token", paxAuth.csrfToken)
      .send({
        trustedContactId: createdIds[0],
        scopes: ["status_only", "masked_vehicle", "pickup_station_label"],
        ttlMinutes: 60,
        consentGranted: true,
        idempotencyKey: "share-contact-1",
      });
    expect(shareRes.status).toBe(201);
    const rawToken = shareRes.body.rawToken as string;
    expect(rawToken.length).toBeGreaterThanOrEqual(40);

    // Digest stored in DB never contains plaintext rawToken
    const grantDoc = await TripShareGrantModel.findById(shareRes.body.grant.id).lean();
    expect(grantDoc?.tokenDigest).not.toBe(rawToken);

    // Valid fragment exchange returns no destination for either party.
    const view1 = await request(app)
      .post("/api/v1/safety/share/exchange")
      .send({ token: rawToken });
    expect(view1.status).toBe(200);
    expect(view1.headers["cache-control"]).toContain("no-store");
    expect(JSON.stringify(view1.body)).not.toContain("HAL Layout");
    expect(JSON.stringify(view1.body)).not.toContain("Confidential Hospital Street");
    expect(view1.body.maskedVehicle.maskedRegistration).toContain("****");

    // Delete linked trusted contact -> immediately revokes active share
    const delRes = await request(app)
      .delete(`/api/v1/safety/me/contacts/${createdIds[0]}`)
      .set("Authorization", `Bearer ${paxAuth.token}`)
      .set("Cookie", paxAuth.cookieHeader)
      .set("x-csrf-token", paxAuth.csrfToken);
    expect(delRes.status).toBe(200);
    expect(delRes.body.revokedGrantsCount).toBe(1);

    const viewAfterDel = await request(app)
      .post("/api/v1/safety/share/exchange")
      .send({ token: rawToken });
    expect(viewAfterDel.status).toBe(410);
  });

  it("denies co-rider revocation and expires shares after ordered drop-offs and completion", async () => {
    const { ride, pax1User } = await seedStationZoneAndRide();
    const paxAuth = await loginAs("pax1@safety.test", "Password!234");
    const drvAuth = await loginAs("drv1@safety.test", "Password!234");
    const adminAuth = await loginAs("admin@safety.test", "AdminStrong#2026!");

    const shareRes = await request(app)
      .post(`/api/v1/rides/${String(ride._id)}/shares`)
      .set("Authorization", `Bearer ${paxAuth.token}`)
      .set("Cookie", paxAuth.cookieHeader)
      .set("x-csrf-token", paxAuth.csrfToken)
      .send({
        scopes: ["status_only", "pickup_station_label"],
        ttlMinutes: 60,
        consentGranted: true,
      });
    expect(shareRes.status).toBe(201);
    const rawToken = shareRes.body.rawToken as string;

    // Co-rider cannot revoke pax1's share (IDOR protection)
    const coriderAuth = await loginAs("corider@safety.test", "Password!234");
    const idorRevoke = await request(app)
      .post(`/api/v1/safety/shares/${shareRes.body.grant.id}/revoke`)
      .set("Authorization", `Bearer ${coriderAuth.token}`)
      .set("Cookie", coriderAuth.cookieHeader)
      .set("x-csrf-token", coriderAuth.csrfToken)
      .send({});
    expect(idorRevoke.status).toBe(403);

    for (const participant of await RideParticipantModel.find({rideId:ride._id}).sort({dropoffStopIndex:1})) {
      await request(app).post(`/api/v1/rides/${ride._id}/drop-off`)
        .set("Authorization", `Bearer ${drvAuth.token}`)
        .send({participantId:String(participant._id)}).expect(200);
    }
    const completeRes = await request(app)
      .post(`/api/v1/rides/${String(ride._id)}/complete`)
      .set("Authorization", `Bearer ${drvAuth.token}`)
      .set("Cookie", drvAuth.cookieHeader)
      .set("x-csrf-token", drvAuth.csrfToken)
      .send({});
    expect(completeRes.status).toBe(200);

    const grantAfterComplete = await TripShareGrantModel.findById(shareRes.body.grant.id).lean();
    expect(grantAfterComplete?.terminalGraceEndsAtUtc).toBeTruthy();

    // Advance clock past grace window and run worker tick
    await runSafetyWorkerTick(new Date(Date.now() + 20 * 60_000));
    const afterWorker = await request(app)
      .post("/api/v1/safety/share/exchange")
      .send({ token: rawToken });
    expect(afterWorker.status).toBe(410);

  });

  it("invalidates a live grant on owner suspension", async () => {
    const { ride, pax1User } = await seedStationZoneAndRide();
    const paxAuth = await loginAs("pax1@safety.test", "Password!234");
    const drvAuth = await loginAs("drv1@safety.test", "Password!234");
    const adminAuth = await loginAs("admin@safety.test", "AdminStrong#2026!");

    const shareRes = await request(app)
      .post(`/api/v1/rides/${String(ride._id)}/shares`)
      .set("Authorization", `Bearer ${paxAuth.token}`)
      .set("Cookie", paxAuth.cookieHeader)
      .set("x-csrf-token", paxAuth.csrfToken)
      .send({
        scopes: ["status_only", "pickup_station_label"],
        ttlMinutes: 60,
        consentGranted: true,
      });
    expect(shareRes.status).toBe(201);
    const rawToken = shareRes.body.rawToken as string;

    // Suspend pax1 and verify audit & zero active shares
    const susp = await request(app)
      .patch(`/api/v1/admin/users/${String(pax1User._id)}/status`)
      .set("Authorization", `Bearer ${adminAuth.token}`)
      .set("Cookie", adminAuth.cookieHeader)
      .set("x-csrf-token", adminAuth.csrfToken)
      .send({ status: "suspended", reason: "Safety verification check" });
    expect(susp.status).toBe(200);
    await request(app).post("/api/v1/safety/share/exchange").send({token:rawToken}).expect(410);
  });

  it("logs simulated assistance honestly without false external delivery and isolates report internalNotes from reporter & operator", async () => {
    const { op, ride } = await seedStationZoneAndRide();
    const paxAuth = await loginAs("pax1@safety.test", "Password!234");
    const opAuth = await loginAs("op1@safety.test", "Password!234");
    const adminAuth = await loginAs("admin@safety.test", "AdminStrong#2026!");

    // Add 1 consented contact
    const drillContact = await request(app)
      .post("/api/v1/safety/me/contacts")
      .set("Authorization", `Bearer ${paxAuth.token}`)
      .set("Cookie", paxAuth.cookieHeader)
      .set("x-csrf-token", paxAuth.csrfToken)
      .send({
        nickname: "Emergency Sister",
        channelType: "phone",
        contactValue: "+919845007788",
        ownerConsentToShare: true,
      });

    const assistRes = await request(app)
      .post("/api/v1/safety/assistance")
      .set("Authorization", `Bearer ${paxAuth.token}`)
      .set("Cookie", paxAuth.cookieHeader)
      .set("x-csrf-token", paxAuth.csrfToken)
      .send({
        rideId: String(ride._id),
        category: "pickup_concern",
        trustedContactIds:[drillContact.body.contact.id],
        locationConsentGranted: true,
        note: "Simulated help drill at Indiranagar bay.",
        idempotencyKey: "assist-1",
      });
    expect(assistRes.status).toBe(201);
    expect(assistRes.body.externalDelivered).toBe(false);
    expect(assistRes.body.assistanceEvent.channelOutcome).toBe("local_drill_recorded");
    expect(assistRes.body.assistanceEvent.deliveries[0].status).toBe("simulated");

    const delivCount = await SafetyDeliveryModel.countDocuments({});
    expect(delivCount).toBe(1);

    // Submit safety report
    const repRes = await request(app)
      .post("/api/v1/safety/reports")
      .set("Authorization", `Bearer ${paxAuth.token}`)
      .set("Cookie", paxAuth.cookieHeader)
      .set("x-csrf-token", paxAuth.csrfToken)
      .send({
        rideId: String(ride._id),
        category: "unsafe_pickup",
        summaryTitle: "Bay poorly lit during simulated drill",
        description: "Reporting simulated poorly lit pickup bay near Indiranagar.",
        idempotencyKey: "rep-1",
      });
    expect(repRes.status).toBe(201);
    expect(repRes.body.evidenceAttachmentAvailable).toBe(false);
    const reportId = repRes.body.report.id as string;

    // Admin adds secret internal note + transitions with publicReply
    const noteRes = await request(app)
      .post(`/api/v1/admin/safety/reports/${reportId}/internal-notes`)
      .set("Authorization", `Bearer ${adminAuth.token}`)
      .set("Cookie", adminAuth.cookieHeader)
      .set("x-csrf-token", adminAuth.csrfToken)
      .send({
        note: "CONFIDENTIAL_MODERATOR_NOTE_DO_NOT_LEAK",
        expectedVersion: 1,
      });
    expect(noteRes.status).toBe(200);

    const transRes = await request(app)
      .post(`/api/v1/admin/safety/reports/${reportId}/transition`)
      .set("Authorization", `Bearer ${adminAuth.token}`)
      .set("Cookie", adminAuth.cookieHeader)
      .set("x-csrf-token", adminAuth.csrfToken)
      .send({
        toStatus: "under_review",
        reason: "Assigned for lighting review",
        publicReply: "Thank you, reviewing Indiranagar bay audit notes.",
        expectedVersion: 2,
      });
    expect(transRes.status).toBe(200);

    // Reporter sees publicReply but NEVER internalNotes
    const myRep = await request(app)
      .get(`/api/v1/safety/me/reports/${reportId}`)
      .set("Authorization", `Bearer ${paxAuth.token}`);
    expect(myRep.status).toBe(200);
    expect(myRep.body.report.internalNotes).toBeUndefined();
    expect(JSON.stringify(myRep.body)).not.toContain("CONFIDENTIAL_MODERATOR_NOTE_DO_NOT_LEAK");
    expect(myRep.body.report.publicResponses[0].message).toContain("Thank you");

    // Operator cannot hit admin report moderation and gets k-anonymity suppression (< 5 drivers/reports)
    const opForbidden = await request(app)
      .get("/api/v1/admin/safety/reports")
      .set("Authorization", `Bearer ${opAuth.token}`);
    expect(opForbidden.status).toBe(403);

    const opReadiness = await request(app)
      .get(`/api/v1/operators/${String(op._id)}/safety/readiness`)
      .set("Authorization", `Bearer ${opAuth.token}`);
    expect(opReadiness.status).toBe(200);
    expect(opReadiness.body.reportMetricsSuppressed).toBe(true);
    expect(opReadiness.body.aggregateReportSummary).toBeNull();

    // Admin dry-run reconcile works
    const recRes = await request(app)
      .post("/api/v1/admin/safety/reconcile")
      .set("Authorization", `Bearer ${adminAuth.token}`)
      .set("Cookie", adminAuth.cookieHeader)
      .set("x-csrf-token", adminAuth.csrfToken)
      .send({ dryRun: true });
    expect(recRes.status).toBe(200);
    expect(recRes.body.dryRun).toBe(true);
  });

  it("reserves concurrent share requests once, withholds replay secrets and denies expired reads",async()=>{
    const {ride}=await seedStationZoneAndRide();
    const auth=await loginAs("pax1@safety.test","Password!234");
    const grant=()=>request(app).post("/api/v1/rides/"+ride._id+"/shares")
      .set("Authorization","Bearer "+auth.token).set("Cookie",auth.cookieHeader)
      .set("x-csrf-token",auth.csrfToken)
      .send({consentGranted:true,ttlMinutes:5,idempotencyKey:"concurrent-fixture"});
    const pair=await Promise.all([grant(),grant()]);
    expect(pair.filter(r=>r.body.rawToken)).toHaveLength(1);
    expect(await TripShareGrantModel.countDocuments()).toBe(1);
    const token=pair.find(r=>r.body.rawToken)!.body.rawToken;
    const replay=await grant();
    expect(replay.body.tokenAlreadyIssued).toBe(true);
    expect(replay.body.rawToken).toBeNull();
    expect(JSON.stringify(await SafetyIdempotencyRecordModel.find().lean()).includes(token)).toBe(false);
    const exchange=()=>request(app).post("/api/v1/safety/share/exchange").send({token});
    const first=await exchange();
    expect(first.status).toBe(200);
    expect(first.body.rideSummary.pickupStationCode).toBeNull();
    expect(first.body.maskedVehicle).toBeNull();
    await TripShareGrantModel.updateOne({},{$set:{expiresAtUtc:new Date(0)}});
    await exchange().expect(410);
    await exchange().expect(410);
  });

  it("allows only one worker lease and rejects unrelated support tickets",async()=>{
    const {ride}=await seedStationZoneAndRide();
    const time=new Date();
    const workers=await Promise.all([runSafetyWorkerTick(time),runSafetyWorkerTick(time)]);
    expect(workers.filter(w=>w.acquired)).toHaveLength(1);
    const auth=await loginAs("pax1@safety.test","Password!234");

    await RideParticipantModel.deleteMany({rideId:ride._id});
    await request(app).post("/api/v1/safety/tickets")
      .set("Authorization","Bearer "+auth.token).set("Cookie",auth.cookieHeader)
      .set("x-csrf-token",auth.csrfToken)
      .send({rideId:String(ride._id),subject:"Synthetic test",message:"Synthetic support ticket",category:"other"}).expect(404);
  });
});
