import { Router } from "express";
import {
  requireActiveAccount,
  requireAuth,
  requireRole,
} from "../../middleware/auth.js";
import * as adminController from "./admin.controller.js";
import * as positioningController from "../positioning/positioning.controller.js";
import * as poolingController from "../pooling/pooling.controller.js";
import * as rideController from "../rides/ride.controller.js";
import * as commuteController from "../commutes/commute.controller.js";
import * as disruptionController from "../disruptions/disruption.controller.js";
import * as analyticsController from "../analytics/analytics.controller.js";
import * as safetyController from "../safety/safety.controller.js";
import { verifyCsrfProtection } from "../../middleware/csrf.js";

export const adminRouter = Router();

adminRouter.use(requireAuth, requireActiveAccount, requireRole("admin"));

adminRouter.get("/users", adminController.listUsers);
adminRouter.get("/drivers", adminController.listDrivers);
adminRouter.get("/vehicles", adminController.listVehicles);
adminRouter.get("/operators", adminController.listOperators);
adminRouter.patch("/users/:id/status", adminController.updateUserStatus);
adminRouter.post("/drivers/:id/review", adminController.reviewDriver);
adminRouter.post("/vehicles/:id/review", adminController.reviewVehicle);
adminRouter.post("/operators/:id/review", adminController.reviewOperator);
adminRouter.post(
  "/users/:id/revoke-sessions",
  adminController.revokeUserSessions
);
adminRouter.get("/audit-logs", adminController.listAuditLogs);
adminRouter.get("/positioning/status", positioningController.getAdminPositioningStatus);
adminRouter.get("/positioning/policies", positioningController.getAdminPositioningPolicies);
adminRouter.patch(
  "/positioning/policies",
  verifyCsrfProtection,
  positioningController.updateAdminPositioningPolicy
);
adminRouter.get(
  "/positioning/diagnostics",
  positioningController.getAdminPositioningDiagnostics
);
adminRouter.get(
  "/pooling/diagnostics",
  poolingController.getAdminPoolingDiagnostics
);
adminRouter.patch(
  "/pooling/policies",
  verifyCsrfProtection,
  poolingController.updateAdminPoolingPolicy
);
adminRouter.post(
  "/pooling/reconcile",
  verifyCsrfProtection,
  poolingController.reconcileAdminPooling
);
adminRouter.get("/rides/diagnostics", rideController.getAdminRidesDiagnostics);
adminRouter.post(
  "/rides/reconcile",
  verifyCsrfProtection,
  rideController.adminReconcileRides
);
adminRouter.patch(
  "/rides/policies",
  verifyCsrfProtection,
  rideController.adminUpdateRidePolicy
);
adminRouter.post(
  "/rides/requests/:id/cancel",
  verifyCsrfProtection,
  rideController.adminCancelRequest
);
adminRouter.post(
  "/rides/offers/:id/expire",
  verifyCsrfProtection,
  rideController.adminExpireOffer
);
adminRouter.post(
  "/rides/:id/flag",
  verifyCsrfProtection,
  rideController.adminFlagRide
);
adminRouter.get("/commutes/diagnostics", commuteController.getAdminDiagnostics);
adminRouter.post(
  "/commutes/reconcile",
  verifyCsrfProtection,
  commuteController.adminReconcile
);
adminRouter.patch(
  "/commutes/policies",
  verifyCsrfProtection,
  commuteController.adminUpdatePolicy
);
adminRouter.get("/disruptions/diagnostics", disruptionController.getAdminDiagnostics);
adminRouter.post(
  "/disruptions/manual-notices",
  verifyCsrfProtection,
  disruptionController.postAdminManualIngest
);
adminRouter.post(
  "/disruptions/simulate",
  verifyCsrfProtection,
  disruptionController.postAdminSimulateScenarios
);
adminRouter.post(
  "/disruptions/:id/transition",
  verifyCsrfProtection,
  disruptionController.postAdminTransition
);
adminRouter.post(
  "/disruptions/reconcile",
  verifyCsrfProtection,
  disruptionController.postAdminReconcile
);
adminRouter.patch(
  "/disruptions/policies",
  verifyCsrfProtection,
  disruptionController.patchAdminPolicy
);
adminRouter.get("/analytics/overview", analyticsController.getAdminOverview);
adminRouter.get("/analytics/data-quality", analyticsController.getAdminDataQuality);
adminRouter.get("/analytics/pilot-readiness", analyticsController.getAdminPilotReadiness);
adminRouter.post(
  "/analytics/reconcile",
  verifyCsrfProtection,
  analyticsController.postAdminReconcile
);
adminRouter.get("/safety/reports", safetyController.adminListReports);
adminRouter.get("/safety/reports/:id", safetyController.adminGetReportDetail);
adminRouter.post(
  "/safety/reports/:id/transition",
  verifyCsrfProtection,
  safetyController.adminTransitionReport
);
adminRouter.post(
  "/safety/reports/:id/internal-notes",
  verifyCsrfProtection,
  safetyController.adminAddInternalNote
);
adminRouter.get("/safety/readiness", safetyController.adminReadiness);
adminRouter.post(
  "/safety/reconcile",
  verifyCsrfProtection,
  safetyController.adminReconcile
);
