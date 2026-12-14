import type { Server as HttpServer } from "node:http";
import mongoose from "mongoose";
import { Server as SocketIOServer, type Socket } from "socket.io";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { MobilityOperatorModel } from "../models/MobilityOperator.model.js";
import { OperatorMembershipModel } from "../models/OperatorMembership.model.js";
import { RideModel } from "../models/Ride.model.js";
import { RideParticipantModel } from "../models/RideParticipant.model.js";
import { UserModel } from "../models/User.model.js";
import { verifyAccessToken } from "../utils/jwt.js";

let activeIo: SocketIOServer | null = null;

function extractSocketToken(socket: Socket): string | null {
  const authToken = socket.handshake.auth?.token;
  if (typeof authToken === "string" && authToken.trim()) {
    return authToken.replace(/^Bearer\s+/i, "").trim();
  }
  const authHeader = socket.handshake.headers?.authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    return authHeader.slice(7).trim();
  }
  return null;
}

export function initializeSocketServer(httpServer: HttpServer): SocketIOServer {
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: env.CLIENT_URL,
      methods: ["GET", "POST"],
      credentials: true,
    },
  });

  io.use(async (socket, next) => {
    try {
      const token = extractSocketToken(socket);
      if (!token) {
        next(new Error("AUTH_REQUIRED"));
        return;
      }

      const payload = verifyAccessToken(token);
      if (!mongoose.Types.ObjectId.isValid(payload.sub)) {
        next(new Error("INVALID_ACCESS_TOKEN"));
        return;
      }

      const user = await UserModel.findById(payload.sub);
      if (!user) {
        next(new Error("AUTH_USER_NOT_FOUND"));
        return;
      }

      if (user.status === "suspended") {
        next(new Error("ACCOUNT_SUSPENDED"));
        return;
      }

      if (user.tokenVersion !== payload.tokenVersion) {
        next(new Error("SESSION_REVOKED"));
        return;
      }

      socket.data.userId = String(user._id);
      socket.data.role = user.role;
      socket.data.operatorIds = [] as string[];
      if (user.role === "operator") {
        const [ownedOps, memberships] = await Promise.all([
          MobilityOperatorModel.find({
            ownerUserId: user._id,
            operationalStatus: "active",
          })
            .select("_id")
            .lean(),
          OperatorMembershipModel.find({
            userId: user._id,
            status: "active",
          })
            .select("operatorId")
            .lean(),
        ]);
        const opIds = new Set<string>([
          ...ownedOps.map((o) => String(o._id)),
          ...memberships.map((m) => String(m.operatorId)),
        ]);
        socket.data.operatorIds = Array.from(opIds);
      }
      next();
    } catch {
      next(new Error("INVALID_ACCESS_TOKEN"));
    }
  });

  io.on("connection", (socket) => {
    const userId = socket.data.userId as string;
    const role = socket.data.role as string;
    const operatorIds = (socket.data.operatorIds as string[]) || [];

    // Join strictly authorized user, role, and verified operator rooms
    void socket.join(`user:${userId}`);
    void socket.join(`role:${role}`);
    for (const opId of operatorIds) {
      void socket.join(`operator:${opId}`);
    }

    logger.info({ socketId: socket.id, userId, role }, "Authenticated Socket.IO client connected");

    // Block arbitrary private room subscription attempts
    socket.on("join_room", (_requestedRoom: unknown, ack?: (res: unknown) => void) => {
      const errPayload = {
        code: "FORBIDDEN_ROOM",
        message: "Direct room subscription is not permitted.",
      };
      socket.emit("auth_error", errPayload);
      if (typeof ack === "function") ack(errPayload);
    });

    // Server-authorized ride-scoped room subscription
    socket.on(
      "subscribe_ride",
      async (rideId: unknown, ack?: (res: unknown) => void) => {
        if (typeof rideId !== "string" || !mongoose.Types.ObjectId.isValid(rideId)) {
          const err = { code: "INVALID_RIDE_ID", message: "Invalid ride ID." };
          socket.emit("auth_error", err);
          if (typeof ack === "function") ack(err);
          return;
        }
        const authorized =
          role === "admin" ||
          Boolean(
            await RideModel.exists({ _id: rideId, driverUserId: userId, active: true })
          ) ||
          Boolean(
            await RideParticipantModel.exists({
              rideId,
              passengerUserId: userId,
              active: true,
            })
          );
        if (!authorized) {
          const err = {
            code: "FORBIDDEN_RIDE_ROOM",
            message: "Not authorized to join this ride room.",
          };
          socket.emit("auth_error", err);
          if (typeof ack === "function") ack(err);
          return;
        }
        await socket.join(`ride:${rideId}`);
        if (typeof ack === "function") ack({ ok: true, room: `ride:${rideId}` });
      }
    );

    socket.on("unsubscribe_ride", async (rideId: unknown) => {
      if (typeof rideId === "string" && mongoose.Types.ObjectId.isValid(rideId)) {
        await socket.leave(`ride:${rideId}`);
      }
    });

    socket.on("disconnect", (reason) => {
      logger.info({ socketId: socket.id, userId, reason }, "Socket.IO client disconnected");
    });
  });

  activeIo = io;
  return io;
}

export function disconnectUserSockets(userId: string): void {
  if (!activeIo) return;
  activeIo.in(`user:${userId}`).disconnectSockets(true);
}

export function disconnectUserFromRideRoom(userId: string, rideId: string): void {
  if (!activeIo) return;
  const userRoomSockets = activeIo.sockets.adapter.rooms.get(`user:${userId}`);
  if (!userRoomSockets) return;
  for (const sid of userRoomSockets) {
    const sock = activeIo.sockets.sockets.get(sid);
    if (sock) {
      void sock.leave(`ride:${rideId}`);
    }
  }
}

export function emitToUser(userId: string, event: string, payload: Record<string, unknown>): void {
  if (!activeIo) return;
  activeIo.to(`user:${userId}`).emit(event, payload);
}

export function emitToRole(role: string, event: string, payload: Record<string, unknown>): void {
  if (!activeIo) return;
  activeIo.to(`role:${role}`).emit(event, payload);
}

export function emitToOperator(
  operatorId: string,
  event: string,
  payload: Record<string, unknown>
): void {
  if (!activeIo) return;
  activeIo.to(`operator:${operatorId}`).emit(event, payload);
}
