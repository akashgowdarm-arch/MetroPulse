import type { IUser } from "../models/User.model.js";

declare global {
  namespace Express {
    interface Request {
      correlationId?: string;
      authUser?: IUser;
    }
  }
}

export {};
