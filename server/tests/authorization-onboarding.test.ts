import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import {
  cleanupTestArtifacts,
  connectTestDb,
  createSeededAdmin,
  resetTestDb,
} from "./helpers/testDb.js";

const VALID_PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const FAKE_EXE_BYTES = Buffer.from("MZ-this-is-not-a-jpeg-image", "utf8");

describe("Phase 2 RBAC, Driver/Vehicle Verification, Operator Isolation, Storage & Admin", () => {
  const app = createApp();

  beforeAll(async () => {
    await connectTestDb();
  });

  beforeEach(async () => {
    await resetTestDb();
  });

  afterAll(async () => {
    await cleanupTestArtifacts();
  });

  it("enforces role boundaries, driver onboarding, private document storage, vehicle checks, and admin review", async () => {
    await createSeededAdmin("admin@metropulse.test");
    const adminLogin = await request(app).post("/api/v1/auth/login").send({
      email: "admin@metropulse.test",
      password: "AdminStrong#2026!",
    });
    const adminToken = adminLogin.body.accessToken as string;

    const passengerReg = await request(app).post("/api/v1/auth/register").send({
      fullName: "Priya Commuter",
      email: "priya@metropulse.test",
      password: "StrongPassword#2026",
      role: "passenger",
    });
    const passengerToken = passengerReg.body.accessToken as string;

    const driverAReg = await request(app).post("/api/v1/auth/register").send({
      fullName: "Ravi Auto",
      email: "ravi@metropulse.test",
      password: "StrongPassword#2026",
      role: "driver",
    });
    const driverAToken = driverAReg.body.accessToken as string;

    const driverBReg = await request(app).post("/api/v1/auth/register").send({
      fullName: "Suresh Auto",
      email: "suresh@metropulse.test",
      password: "StrongPassword#2026",
      role: "driver",
    });
    const driverBToken = driverBReg.body.accessToken as string;

    // Passenger cannot access driver, vehicle, or admin endpoints
    expect(
      (
        await request(app)
          .get("/api/v1/drivers/me")
          .set("Authorization", `Bearer ${passengerToken}`)
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .get("/api/v1/admin/users")
          .set("Authorization", `Bearer ${passengerToken}`)
      ).status
    ).toBe(403);

    // Unverified driver cannot access verified operational capability
    const unverifiedGate = await request(app)
      .get("/api/v1/drivers/me/operational-readiness")
      .set("Authorization", `Bearer ${driverAToken}`);
    expect(unverifiedGate.status).toBe(403);
    expect(unverifiedGate.body.code).toBe("DRIVER_NOT_VERIFIED");

    // Driver A fetches profile and updates permitted details
    const drvProfileRes = await request(app)
      .get("/api/v1/drivers/me")
      .set("Authorization", `Bearer ${driverAToken}`);
    const driverAProfileId = drvProfileRes.body.driverProfile._id as string;

    const patchDrv = await request(app)
      .patch("/api/v1/drivers/me")
      .set("Authorization", `Bearer ${driverAToken}`)
      .send({
        drivingExperienceYears: 6,
        licenseNumber: "KA0320200012345",
        preferredStations: ["Indiranagar", "Hoodi"],
      });
    expect(patchDrv.status).toBe(200);
    expect(patchDrv.body.driverProfile.licenseNumberMasked).toMatch(/^\*+2345$/);

    // Driver A cannot self-approve verificationStatus
    const selfApproveDrv = await request(app)
      .patch("/api/v1/drivers/me")
      .set("Authorization", `Bearer ${driverAToken}`)
      .send({ verificationStatus: "approved" });
    expect(selfApproveDrv.status).toBe(400);

    // Driver A registers a vehicle
    const vehicleRes = await request(app)
      .post("/api/v1/vehicles")
      .set("Authorization", `Bearer ${driverAToken}`)
      .send({
        vehicleCategory: "auto_rickshaw",
        registrationNumber: "KA03AB1234",
        manufacturer: "Bajaj",
        modelName: "RE",
        seatingCapacity: 3,
      });
    expect(vehicleRes.status).toBe(201);
    expect(vehicleRes.body.vehicle.verificationStatus).toBe("pending");
    const vehicleId = vehicleRes.body.vehicle._id as string;

    // Duplicate vehicle registration rejected
    const dupVehicle = await request(app)
      .post("/api/v1/vehicles")
      .set("Authorization", `Bearer ${driverBToken}`)
      .send({
        vehicleCategory: "auto_rickshaw",
        registrationNumber: "ka03ab1234",
        seatingCapacity: 3,
      });
    expect(dupVehicle.status).toBe(409);

    // Cross-account vehicle read denied
    const crossVehicle = await request(app)
      .get(`/api/v1/vehicles/${vehicleId}`)
      .set("Authorization", `Bearer ${driverBToken}`);
    expect(crossVehicle.status).toBe(403);

    // Malicious spoofed executable upload rejected via magic-byte validation
    const badUpload = await request(app)
      .post("/api/v1/verification-documents")
      .set("Authorization", `Bearer ${driverAToken}`)
      .field("entityType", "driver")
      .field("entityId", driverAProfileId)
      .field("documentCategory", "driving_license")
      .attach("file", FAKE_EXE_BYTES, {
        filename: "exploit.jpg",
        contentType: "image/jpeg",
      });
    expect(badUpload.status).toBe(400);
    expect(badUpload.body.code).toBe("INVALID_FILE_SIGNATURE");

    // Valid PNG document upload succeeds privately
    const goodUpload = await request(app)
      .post("/api/v1/verification-documents")
      .set("Authorization", `Bearer ${driverAToken}`)
      .field("entityType", "driver")
      .field("entityId", driverAProfileId)
      .field("documentCategory", "driving_license")
      .attach("file", VALID_PNG_BYTES, {
        filename: "dl-front.png",
        contentType: "image/png",
      });
    expect(goodUpload.status).toBe(201);
    const docId = goodUpload.body.document.id as string;

    // Cross-user private document access denied
    const docAccessDenied = await request(app)
      .get(`/api/v1/verification-documents/${docId}/access`)
      .set("Authorization", `Bearer ${driverBToken}`);
    expect(docAccessDenied.status).toBe(403);

    // Admin can obtain short-lived signed URL and read document bytes
    const adminDocAccess = await request(app)
      .get(`/api/v1/verification-documents/${docId}/access`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(adminDocAccess.status).toBe(200);
    const docContent = await request(app).get(adminDocAccess.body.accessPath as string);
    expect(docContent.status).toBe(200);
    expect(Buffer.compare(docContent.body, VALID_PNG_BYTES)).toBe(0);

    // Driver submits verification
    const submitRes = await request(app)
      .post("/api/v1/drivers/me/verification")
      .set("Authorization", `Bearer ${driverAToken}`);
    expect(submitRes.status).toBe(200);
    expect(submitRes.body.driverProfile.verificationStatus).toBe("under_review");

    // Driver cannot call admin approval
    const unauthApprove = await request(app)
      .post(`/api/v1/admin/drivers/${driverAProfileId}/review`)
      .set("Authorization", `Bearer ${driverAToken}`)
      .send({ decision: "approved" });
    expect(unauthApprove.status).toBe(403);

    // Admin rejection requires rejectionReason
    const missingReason = await request(app)
      .post(`/api/v1/admin/drivers/${driverAProfileId}/review`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ decision: "rejected" });
    expect(missingReason.status).toBe(400);

    // Admin approves driver and vehicle
    const approveDrv = await request(app)
      .post(`/api/v1/admin/drivers/${driverAProfileId}/review`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ decision: "approved", notes: "Verified in dev review" });
    expect(approveDrv.status).toBe(200);

    const approveVeh = await request(app)
      .post(`/api/v1/admin/vehicles/${vehicleId}/review`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ decision: "approved" });
    expect(approveVeh.status).toBe(200);
    expect(approveVeh.body.vehicle.operationalStatus).toBe("active");

    // Verified driver now passes operational readiness gate
    const verifiedGate = await request(app)
      .get("/api/v1/drivers/me/operational-readiness")
      .set("Authorization", `Bearer ${driverAToken}`);
    expect(verifiedGate.status).toBe(200);
    expect(verifiedGate.body.operationalAccessGranted).toBe(true);
  });

  it("enforces mobility operator isolation, verification gating, membership invitations, and admin suspension", async () => {
    await createSeededAdmin("admin@metropulse.test");
    const adminLogin = await request(app).post("/api/v1/auth/login").send({
      email: "admin@metropulse.test",
      password: "AdminStrong#2026!",
    });
    const adminToken = adminLogin.body.accessToken as string;

    const opAReg = await request(app).post("/api/v1/auth/register").send({
      fullName: "Operator A",
      email: "opa@metropulse.test",
      password: "StrongPassword#2026",
      role: "operator",
      organizationName: "Koramangala Shuttles",
    });
    const opAToken = opAReg.body.accessToken as string;

    const opBReg = await request(app).post("/api/v1/auth/register").send({
      fullName: "Operator B",
      email: "opb@metropulse.test",
      password: "StrongPassword#2026",
      role: "operator",
      organizationName: "Whitefield Shuttles",
    });
    const opBToken = opBReg.body.accessToken as string;

    const drvReg = await request(app).post("/api/v1/auth/register").send({
      fullName: "Fleet Driver",
      email: "fleetdrv@metropulse.test",
      password: "StrongPassword#2026",
      role: "driver",
    });
    const drvToken = drvReg.body.accessToken as string;
    const drvUserId = drvReg.body.user.id as string;

    const opAMe = await request(app)
      .get("/api/v1/operators/me")
      .set("Authorization", `Bearer ${opAToken}`);
    const opAId = opAMe.body.operators[0]._id as string;

    // Unverified operator cannot invite members
    const unverifiedInvite = await request(app)
      .post(`/api/v1/operators/${opAId}/members/invite`)
      .set("Authorization", `Bearer ${opAToken}`)
      .send({ email: "fleetdrv@metropulse.test", membershipRole: "fleet_driver" });
    expect(unverifiedInvite.status).toBe(403);
    expect(unverifiedInvite.body.code).toBe("OPERATOR_NOT_VERIFIED");

    // Admin approves Operator A
    const approveOpA = await request(app)
      .post(`/api/v1/admin/operators/${opAId}/review`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ decision: "approved" });
    expect(approveOpA.status).toBe(200);

    // Cross-organization access: Operator B cannot invite or read Operator A's members
    const crossOrgRead = await request(app)
      .get(`/api/v1/operators/${opAId}/members`)
      .set("Authorization", `Bearer ${opBToken}`);
    expect(crossOrgRead.status).toBe(403);

    // Verified Operator A invites fleet driver
    const inviteRes = await request(app)
      .post(`/api/v1/operators/${opAId}/members/invite`)
      .set("Authorization", `Bearer ${opAToken}`)
      .send({ email: "fleetdrv@metropulse.test", membershipRole: "fleet_driver" });
    expect(inviteRes.status).toBe(201);
    const membershipId = inviteRes.body.membership._id as string;

    // Invited user accepts invitation
    const acceptRes = await request(app)
      .patch(`/api/v1/operators/${opAId}/members/${membershipId}`)
      .set("Authorization", `Bearer ${drvToken}`)
      .send({ status: "active" });
    expect(acceptRes.status).toBe(200);
    expect(acceptRes.body.membership.status).toBe("active");

    // Admin suspends fleet driver -> immediate API and login block
    const suspendRes = await request(app)
      .patch(`/api/v1/admin/users/${drvUserId}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: "suspended", reason: "Policy review" });
    expect(suspendRes.status).toBe(200);

    const suspendedApi = await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${drvToken}`);
    expect(suspendedApi.status).toBe(401);

    const suspendedLogin = await request(app).post("/api/v1/auth/login").send({
      email: "fleetdrv@metropulse.test",
      password: "StrongPassword#2026",
    });
    expect(suspendedLogin.status).toBe(403);
    expect(suspendedLogin.body.code).toBe("ACCOUNT_SUSPENDED");

    // Admin paginated users & audit logs
    const usersPage = await request(app)
      .get("/api/v1/admin/users?page=1&limit=2")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(usersPage.status).toBe(200);
    expect(usersPage.body.users.length).toBeLessThanOrEqual(2);
    expect(usersPage.body.pagination.total).toBeGreaterThanOrEqual(4);

    const auditLogs = await request(app)
      .get("/api/v1/admin/audit-logs?page=1&limit=10")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(auditLogs.status).toBe(200);
    expect(auditLogs.body.logs.length).toBeGreaterThan(0);
  });
});
