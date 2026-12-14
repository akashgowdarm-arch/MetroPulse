import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CheckCheck, RefreshCw } from "lucide-react";
import { useEffect } from "react";
import { Link } from "react-router-dom";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/StateViews";
import { useAuth } from "@/context/AuthContext";
import { getTranslator } from "@/i18n/translations";
import type { ApiClientError } from "@/services/apiClient";
import * as ridesService from "@/services/ridesService";
import { formatIstDateTime, isSafeInternalPath } from "@/utils/format";

export function PassengerNotificationsPage() {
  const { user } = useAuth();
  const t = getTranslator(user?.preferredLanguage ?? "en");
  const queryClient = useQueryClient();

  const notifQ = useQuery({
    queryKey: ["my-notifications"],
    queryFn: ridesService.fetchMyNotifications,
  });

  const readMutation = useMutation({
    mutationFn: ridesService.markNotificationRead,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["my-notifications"] }),
  });

  const readAllMutation = useMutation({
    mutationFn: ridesService.markAllNotificationsRead,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["my-notifications"] }),
  });

  useEffect(() => {
    const handler = () => void queryClient.invalidateQueries({ queryKey: ["my-notifications"] });
    window.addEventListener("mp:rides-socket", handler);
    return () => window.removeEventListener("mp:rides-socket", handler);
  }, [queryClient]);

  if (notifQ.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  if (notifQ.isError || !notifQ.data) {
    return (
      <ErrorState
        message={(notifQ.error as ApiClientError)?.message ?? "Unable to load notifications."}
        onRetry={() => void notifQ.refetch()}
      />
    );
  }

  const { notifications, unreadCount } = notifQ.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Bell className="h-5 w-5 text-primary" />
          <h1 className="text-2xl font-bold">{t.rideNotificationsTitle}</h1>
          <Badge variant={unreadCount > 0 ? "warning" : "success"}>
            {unreadCount} unread
          </Badge>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void notifQ.refetch()}
          >
            <RefreshCw className="h-4 w-4" />
            Refresh
          </Button>
          {unreadCount > 0 && (
            <Button
              type="button"
              size="sm"
              disabled={readAllMutation.isPending}
              onClick={() => readAllMutation.mutate()}
            >
              <CheckCheck className="h-4 w-4" />
              Mark All Read
            </Button>
          )}
        </div>
      </div>

      <Alert variant="info" title="In-App Owner-Scoped Notifications Only">
        Notifications never expose pickup boarding secrets or residential GPS coordinates. External SMS and push channels are disabled in development.
      </Alert>

      {notifications.length === 0 ? (
        <EmptyState
          title="No notifications yet"
          description="Ride offer, driver assignment, arrival, boarding, and cancellation notices appear here."
        />
      ) : (
        <div className="space-y-3">
          {notifications.map((n) => (
            <Card key={n.id} className="space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={n.isSimulated ? "simulated" : "success"}>
                    {n.dataMode}
                  </Badge>
                  <Badge variant={n.readAtUtc ? "default" : "warning"}>
                    {n.readAtUtc ? "Read" : "Unread"}
                  </Badge>
                  <span className="font-semibold text-sm">{n.title}</span>
                </div>
                <span className="text-[11px] text-muted">
                  {formatIstDateTime(n.createdAt)}
                </span>
              </div>
              <p className="text-muted">{n.body}</p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {n.deepLink && isSafeInternalPath(n.deepLink) && (
                  <Link
                    to={n.deepLink}
                    className="font-medium text-primary hover:underline"
                  >
                    Open Workspace →
                  </Link>
                )}
                {!n.readAtUtc && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={readMutation.isPending}
                    onClick={() => readMutation.mutate(n.id)}
                  >
                    Mark Read
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
