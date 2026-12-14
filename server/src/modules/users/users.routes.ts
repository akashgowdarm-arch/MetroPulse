import { Router } from "express";
import { requireActiveAccount, requireAuth } from "../../middleware/auth.js";
import * as usersController from "./users.controller.js";

export const usersRouter = Router();

usersRouter.use(requireAuth, requireActiveAccount);

usersRouter.get("/me", usersController.getMyProfile);
usersRouter.patch("/me", usersController.updateMyProfile);
