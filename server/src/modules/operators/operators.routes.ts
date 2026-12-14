import { Router } from "express";
import {
  requireActiveAccount,
  requireAuth,
  requireOperatorMembership,
  requireRole,
  requireVerifiedOperator,
} from "../../middleware/auth.js";
import * as operatorsController from "./operators.controller.js";
import * as positioningController from "../positioning/positioning.controller.js";
import * as poolingController from "../pooling/pooling.controller.js";
import * as rideController from "../rides/ride.controller.js";
import * as commuteController from "../commutes/commute.controller.js";
import * as disruptionController from "../disruptions/disruption.controller.js";
import * as analyticsController from "../analytics/analytics.controller.js";
import * as safetyController from "../safety/safety.controller.js";

export const operatorsRouter = Router();

operatorsRouter.use(requireAuth, requireActiveAccount);

operatorsRouter.post(
  "/",
  requireRole("operator"),
  operatorsController.createOperator
);
operatorsRouter.get("/me", operatorsController.getMyOperators);
operatorsRouter.patch(
  "/:id",
  requireOperatorMembership(["owner", "manager"]),
  operatorsController.updateOperator
);
operatorsRouter.post(
  "/:id/verification",
  requireOperatorMembership(["owner", "manager"]),
  operatorsController.submitOperatorVerification
);
operatorsRouter.post(
  "/:id/members/invite",
  requireVerifiedOperator,
  requireOperatorMembership(["owner", "manager"]),
  operatorsController.inviteOperatorMember
);
operatorsRouter.get(
  "/:id/members",
  requireOperatorMembership(["owner", "manager", "dispatcher"]),
  operatorsController.listOperatorMembers
);
operatorsRouter.patch(
  "/:id/members/:memberId",
  operatorsController.updateOperatorMembership
);
operatorsRouter.get(
  "/:id/positioning/overview",
  requireVerifiedOperator,
  requireOperatorMembership(["owner", "manager", "dispatcher"]),
  positioningController.getOperatorPositioningOverview
);
operatorsRouter.get(
  "/:id/pooling/overview",
  requireVerifiedOperator,
  requireOperatorMembership(["owner", "manager", "dispatcher"]),
  poolingController.getOperatorPoolingOverview
);
operatorsRouter.get(
  "/:id/rides/overview",
  requireVerifiedOperator,
  requireOperatorMembership(["owner", "manager", "dispatcher"]),
  rideController.getOperatorRidesOverview
);
operatorsRouter.get(
  "/:id/commutes/overview",
  requireVerifiedOperator,
  requireOperatorMembership(["owner", "manager", "dispatcher"]),
  commuteController.getOperatorCommutesOverview
);
operatorsRouter.get(
  "/:id/disruptions/overview",
  requireVerifiedOperator,
  requireOperatorMembership(["owner", "manager", "dispatcher"]),
  disruptionController.getOperatorOverview
);
operatorsRouter.get(
  "/:id/analytics/summary",
  requireVerifiedOperator,
  requireOperatorMembership(["owner", "manager", "dispatcher"]),
  analyticsController.getOperatorSummary
);
operatorsRouter.get(
  "/:id/analytics/fleet",
  requireVerifiedOperator,
  requireOperatorMembership(["owner", "manager", "dispatcher"]),
  analyticsController.getOperatorFleet
);
operatorsRouter.get(
  "/:id/analytics/stations",
  requireVerifiedOperator,
  requireOperatorMembership(["owner", "manager", "dispatcher"]),
  analyticsController.getOperatorStations
);
operatorsRouter.get(
  "/:id/analytics/trends",
  requireVerifiedOperator,
  requireOperatorMembership(["owner", "manager", "dispatcher"]),
  analyticsController.getOperatorTrends
);
operatorsRouter.get(
  "/:id/analytics/export",
  requireVerifiedOperator,
  requireOperatorMembership(["owner", "manager", "dispatcher"]),
  analyticsController.exportOperatorCsv
);
operatorsRouter.get(
  "/:id/safety/readiness",
  requireVerifiedOperator,
  requireOperatorMembership(["owner", "manager", "dispatcher"]),
  safetyController.getOperatorSafetyReadiness
);
