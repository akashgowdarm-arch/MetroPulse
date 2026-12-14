import { Router } from "express";
import { requireActiveAccount, requireAuth } from "../../middleware/auth.js";
import * as docsController from "./verificationDocuments.controller.js";

export const verificationDocumentsRouter = Router();

// Signed-token content retrieval enforces HMAC verification directly
verificationDocumentsRouter.get(
  "/:id/content",
  docsController.streamPrivateDocumentContent
);

verificationDocumentsRouter.use(requireAuth, requireActiveAccount);

verificationDocumentsRouter.post(
  "/",
  docsController.uploadMiddleware.single("file"),
  docsController.uploadVerificationDocument
);
verificationDocumentsRouter.get("/me", docsController.listMyVerificationDocuments);
verificationDocumentsRouter.get("/:id/access", docsController.getDocumentSignedAccess);
