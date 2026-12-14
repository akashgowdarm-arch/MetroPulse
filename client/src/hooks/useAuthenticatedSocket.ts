import { useEffect, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { getAccessToken } from "@/services/apiClient";
import { useAuth } from "@/context/AuthContext";

const SOCKET_URL =
  import.meta.env.VITE_SOCKET_URL || "http://localhost:5000";

export type SocketConnectionState =
  | "disconnected"
  | "connecting"
  | "connected"
  | "error";

export function useAuthenticatedSocket() {
  const { user, handleSessionExpired } = useAuth();
  const [status, setStatus] = useState<SocketConnectionState>("disconnected");
  const [lastError, setLastError] = useState<string | null>(null);

  useEffect(() => {
    const token = getAccessToken();
    if (!user || user.status !== "active" || !token) {
      setStatus("disconnected");
      return;
    }

    setStatus("connecting");
    setLastError(null);

    const socket: Socket = io(SOCKET_URL, {
      auth: { token },
      transports: ["websocket", "polling"],
      reconnectionAttempts: 5,
      reconnectionDelay: 1500,
      reconnectionDelayMax: 4000,
      randomizationFactor: 0.4,
    });

    const onConnect = () => {
      setStatus("connected");
      setLastError(null);
      window.dispatchEvent(new CustomEvent("mp:rides-socket", { detail: { event: "socket.connected", payload: {} } }));
      window.dispatchEvent(new CustomEvent("mp:commutes-socket", { detail: { event: "socket.connected", payload: {} } }));
    };

    const onDisconnect = () => {
      setStatus("disconnected");
    };

    const onConnectError = (err: Error) => {
      setStatus("error");
      setLastError(err.message);
      if (
        err.message === "ACCOUNT_SUSPENDED" ||
        err.message === "SESSION_REVOKED"
      ) {
        socket.disconnect();
        handleSessionExpired(err.message);
      }
    };

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("connect_error", onConnectError);

    const forwardEvents = [
      "availability:updated",
      "positioning:updated",
      "positioning:invalidated",
      "supply:updated",
      "pooling.proposal.updated",
      "pooling.intent.updated",
      "pooling.quote.expired",
      "pooling.capacity.invalidated",
      "ride.request.updated",
      "ride.offer.updated",
      "ride.assignment.updated",
      "ride.status.updated",
      "ride.participant.updated",
      "ride.message.created",
      "notification.created",
      "commute.occurrence.updated",
      "commute.match.available",
      "commute.review.expired",
      "commute.handoff.updated",
      "disruption.status.updated",
      "disruption.assessment.invalidated",
      "disruption.alternative.expired",
      "disruption.journey.affected",
      "analytics.updated",
    ] as const;
    const handlers = forwardEvents.map((evt) => {
      const fn = (payload: unknown) => {
        window.dispatchEvent(
          new CustomEvent("mp:positioning-socket", {
            detail: { event: evt, payload },
          })
        );
        if (evt.startsWith("pooling.")) {
          window.dispatchEvent(
            new CustomEvent("mp:pooling-socket", {
              detail: { event: evt, payload },
            })
          );
        }
        if (evt.startsWith("ride.") || evt === "notification.created") {
          window.dispatchEvent(
            new CustomEvent("mp:rides-socket", {
              detail: { event: evt, payload },
            })
          );
        }
        if (evt.startsWith("commute.") || evt === "notification.created") {
          window.dispatchEvent(
            new CustomEvent("mp:commutes-socket", {
              detail: { event: evt, payload },
            })
          );
        }
        if (evt.startsWith("disruption.") || evt === "notification.created") {
          window.dispatchEvent(
            new CustomEvent("mp:disruptions-socket", {
              detail: { event: evt, payload },
            })
          );
        }
        if (evt === "analytics.updated") {
          window.dispatchEvent(
            new CustomEvent("mp:analytics-socket", {
              detail: { event: evt, payload },
            })
          );
        }
      };
      socket.on(evt, fn);
      return { evt, fn };
    });

    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("connect_error", onConnectError);
      for (const { evt, fn } of handlers) {
        socket.off(evt, fn);
      }
      socket.disconnect();
    };
  }, [user, handleSessionExpired]);

  return { status, lastError };
}
