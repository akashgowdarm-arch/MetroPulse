import { lowData } from "@/utils/lowData";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BarChart3,
  Car,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Compass,
  Plus,
  UserCheck,
} from "lucide-react";
import { lazy, Suspense, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { Link } from "react-router-dom";
const DemandChart=lazy(()=>import("./DemandChart"));
import { z } from "zod";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input, Select } from "@/components/ui/Input";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/StateViews";
import { useAuth } from "@/context/AuthContext";
import { DocumentUploadPanel } from "@/features/verification/DocumentUploadPanel";
import type { ApiClientError } from "@/services/apiClient";
import * as driverService from "@/services/driverService";
import * as forecastService from "@/services/forecastService";
import * as metroService from "@/services/metroService";
import { DriverPositioningPage } from "./DriverPositioningPage";
import type { StationForecastDTO } from "@/types/forecast";
import { formatIstDateTime } from "@/utils/format";

const CorridorMap = lazy(() =>
  import("@/features/map/CorridorMap").then((m) => ({ default: m.CorridorMap }))
);

function statusBadgeVariant(status?: string) {
  if (status === "approved") return "success" as const;
  if (status === "rejected" || status === "suspended") return "error" as const;
  return "warning" as const;
}

export function DriverHomePage() {
  const { user } = useAuth();
  const profileQuery = useQuery({
    queryKey: ["driver-profile", user?.id],
    queryFn: driverService.fetchMyDriverProfile,
    enabled: Boolean(user),
  });
  const vehiclesQuery = useQuery({
    queryKey: ["my-vehicles", user?.id],
    queryFn: () => driverService.fetchMyVehicles(1, 20),
    enabled: Boolean(user),
  });
  const docsQuery = useQuery({
    queryKey: ["my-verification-documents", user?.id],
    queryFn: () => driverService.fetchMyVerificationDocuments(1, 20),
    enabled: Boolean(user),
  });

  if (!user || profileQuery.isLoading || !profileQuery.data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-44 w-full" />
      </div>
    );
  }
  if (profileQuery.isError) {
    return (
      <ErrorState
        message={(profileQuery.error as ApiClientError).message}
        onRetry={() => void profileQuery.refetch()}
      />
    );
  }

  const profile = profileQuery.data!;
  const vehicles = vehiclesQuery.data?.vehicles ?? [];
  const docs = docsQuery.data?.documents ?? [];
  const profileReady = Boolean(profile.licenseNumberMasked);
  const vehicleReady = vehicles.length > 0;
  const docsReady = docs.some((d) => d.entityType === "driver");
  const isApproved = profile.verificationStatus === "approved";

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold">Driver Operations Console</h1>
          <p className="text-xs text-muted">
            {user?.fullName} · Category: {profile.driverCategory}
          </p>
        </div>
        <Badge variant={statusBadgeVariant(profile.verificationStatus)}>
          Verification: {profile.verificationStatus}
        </Badge>
      </div>

      {!isApproved && (
        <Alert
          variant={profile.verificationStatus === "rejected" ? "error" : "warning"}
          title={
            profile.verificationStatus === "rejected"
              ? "Driver Verification Rejected — Action Needed"
              : "Operational Capabilities Locked Until Verification Approval"
          }
        >
          {profile.verificationStatus === "rejected" &&
          profile.reviewInfo?.rejectionReason
            ? `Reason: ${profile.reviewInfo.rejectionReason}. Update your profile/documents and resubmit.`
            : "Unverified drivers cannot access live availability or ride coordination. Complete the onboarding steps below."}
        </Alert>
      )}

      {/* Actionable Onboarding Progress */}
      <Card className="space-y-4">
        <CardTitle>Driver Onboarding Progress</CardTitle>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              label: "1. Driver Profile & Licence",
              done: profileReady,
              to: "/driver/profile",
            },
            {
              label: "2. Vehicle Registered",
              done: vehicleReady,
              to: "/driver/vehicles",
            },
            {
              label: "3. Private KYC Document",
              done: docsReady,
              to: "/driver/verification",
            },
            {
              label: "4. Administrator Approval",
              done: isApproved,
              to: "/driver/verification",
            },
          ].map((step) => (
            <Link
              key={step.label}
              to={step.to}
              className="flex items-center justify-between rounded-xl border border-border bg-background p-3.5 text-xs hover:border-primary/40"
            >
              <span className="font-medium">{step.label}</span>
              {step.done ? (
                <CheckCircle2 className="h-4 w-4 text-success" />
              ) : (
                <Clock className="h-4 w-4 text-warning" />
              )}
            </Link>
          ))}
        </div>
      </Card>

      <div className="grid gap-4 md:grid-cols-3">
        <Card className="space-y-2">
          <div className="flex items-center justify-between">
            <UserCheck className="h-5 w-5 text-primary" />
            <Badge variant="success">Live API</Badge>
          </div>
          <h2 className="text-sm font-semibold">Driver Profile</h2>
          <p className="text-xs text-muted">
            Preferred stations: {profile.preferredStations.length || "None selected"}
          </p>
          <Button asChild variant="outline" size="sm">
            <Link to="/driver/profile">Edit Driver Profile</Link>
          </Button>
        </Card>

        <Card className="space-y-2">
          <div className="flex items-center justify-between">
            <Car className="h-5 w-5 text-secondary" />
            <Badge variant="success">Live API</Badge>
          </div>
          <h2 className="text-sm font-semibold">Registered Vehicles ({vehicles.length})</h2>
          <p className="text-xs text-muted">
            Register auto-rickshaws or shuttle vehicles for review.
          </p>
          <Button asChild variant="outline" size="sm">
            <Link to="/driver/vehicles">Manage Vehicles</Link>
          </Button>
        </Card>

        <Card className="space-y-2">
          <div className="flex items-center justify-between">
            <Compass className="h-5 w-5 text-warning" />
            <Badge variant="simulated">Preview (Phase 5–6)</Badge>
          </div>
          <h2 className="text-sm font-semibold">Demand &amp; Positioning Previews</h2>
          <p className="text-xs text-muted">
            Explore 5/15/30-min forecast layouts using clearly labelled synthetic data.
          </p>
          <Button asChild variant="outline" size="sm">
            <Link to="/driver/demand">View Forecast Preview</Link>
          </Button>
        </Card>
      </div>
    </div>
  );
}

const driverProfileSchema = z.object({
  driverCategory: z.enum(["auto_rickshaw", "shared_shuttle", "cab"]),
  drivingExperienceYears: z.coerce.number().int().min(0).max(70),
  licenseNumber: z.string().trim().min(6).max(32).optional().or(z.literal("")),
  activeVehicleId: z.string().optional(),
});

export function DriverProfilePage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const profileQuery = useQuery({
    queryKey: ["driver-profile", user?.id],
    queryFn: driverService.fetchMyDriverProfile,
    enabled: Boolean(user),
  });
  const vehiclesQuery = useQuery({
    queryKey: ["my-vehicles", user?.id],
    queryFn: () => driverService.fetchMyVehicles(1, 50),
    enabled: Boolean(user),
  });
  const metroStationsQuery = useQuery({
    queryKey: ["driver-profile-stations"],
    queryFn: () => metroService.fetchMetroStations({ limit: 50 }),
    enabled: Boolean(user),
  });

  const [selectedStations, setSelectedStations] = useState<string[] | null>(null);

  const form = useForm<z.input<typeof driverProfileSchema>, unknown, z.output<typeof driverProfileSchema>>({
    resolver: zodResolver(driverProfileSchema),
    values: {
      driverCategory: profileQuery.data?.driverCategory ?? "auto_rickshaw",
      drivingExperienceYears: profileQuery.data?.drivingExperienceYears ?? 0,
      licenseNumber: "",
      activeVehicleId: profileQuery.data?.activeVehicleId ?? "",
    },
  });

  const updateMutation = useMutation({
    mutationFn: driverService.updateMyDriverProfile,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["driver-profile", user?.id] });
    },
  });

  if (!user || profileQuery.isLoading || !profileQuery.data) {
    return <Skeleton className="h-64 w-full" />;
  }
  if (profileQuery.isError) {
    return (
      <ErrorState
        message={(profileQuery.error as ApiClientError).message}
        onRetry={() => void profileQuery.refetch()}
      />
    );
  }

  const profile = profileQuery.data!;
  const stations = selectedStations ?? profile.preferredStations;

  const toggleStation = (stationName: string) => {
    const next = stations.includes(stationName)
      ? stations.filter((s) => s !== stationName)
      : [...stations, stationName];
    setSelectedStations(next);
  };

  return (
    <Card className="space-y-5">
      <CardHeader>
        <CardTitle>Driver Profile Details</CardTitle>
        <p className="text-xs text-muted">
          Licence numbers are masked before storage ({profile.licenseNumberMasked ?? "none saved"}). Verification status cannot be modified here.
        </p>
      </CardHeader>

      {updateMutation.isError && (
        <Alert variant="error">
          {(updateMutation.error as ApiClientError).message}
        </Alert>
      )}
      {updateMutation.isSuccess && (
        <Alert variant="success">Driver profile updated.</Alert>
      )}

      <form
        onSubmit={form.handleSubmit((values) =>
          updateMutation.mutate({
            driverCategory: values.driverCategory,
            drivingExperienceYears: values.drivingExperienceYears,
            ...(values.licenseNumber ? { licenseNumber: values.licenseNumber } : {}),
            preferredStations: stations,
            activeVehicleId: values.activeVehicleId ? values.activeVehicleId : null,
          })
        )}
        className="space-y-4"
        noValidate
      >
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label htmlFor="drv-cat" className="block text-xs font-medium">
              Driver category
            </label>
            <Select id="drv-cat" {...form.register("driverCategory")} className="mt-1.5">
              <option value="auto_rickshaw">Auto-Rickshaw</option>
              <option value="shared_shuttle">Shared Shuttle</option>
              <option value="cab">Cab</option>
            </Select>
          </div>
          <div>
            <label htmlFor="drv-exp" className="block text-xs font-medium">
              Experience (years)
            </label>
            <Input
              id="drv-exp"
              type="number"
              {...form.register("drivingExperienceYears")}
              className="mt-1.5"
            />
          </div>
          <div>
            <label htmlFor="drv-lic" className="block text-xs font-medium">
              Update licence number (masked on save)
            </label>
            <Input
              id="drv-lic"
              placeholder={profile.licenseNumberMasked ?? "KA0320200012345"}
              {...form.register("licenseNumber")}
              className="mt-1.5"
            />
          </div>
        </div>

        <div>
          <label htmlFor="drv-veh" className="block text-xs font-medium">
            Active vehicle
          </label>
          <Select id="drv-veh" {...form.register("activeVehicleId")} className="mt-1.5">
            <option value="">None selected</option>
            {(vehiclesQuery.data?.vehicles ?? []).map((v) => (
              <option key={v._id} value={v._id}>
                {v.registrationNumber} ({v.vehicleCategory} · {v.verificationStatus})
              </option>
            ))}
          </Select>
        </div>

        <div>
          <p className="mb-2 text-xs font-medium">
            Preferred Purple Line operating stations (verified Phase 4 registry)
          </p>
          {metroStationsQuery.isLoading ? (
            <Skeleton className="h-14 w-full" />
          ) : (
            <div className="flex flex-wrap gap-2">
              {(metroStationsQuery.data?.stations ?? []).map((s) => {
                const active =
                  stations.includes(s.canonicalName) ||
                  stations.includes(s.stationCode);
                return (
                  <button
                    key={s.stationCode}
                    type="button"
                    onClick={() => toggleStation(s.canonicalName)}
                    className={`rounded-lg border px-2.5 py-1 text-xs transition-colors ${
                      active
                        ? "border-primary bg-primary/15 text-primary"
                        : "border-border bg-background text-muted hover:text-foreground"
                    }`}
                  >
                    {s.canonicalName} ({s.stationCode})
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <Button type="submit" disabled={updateMutation.isPending}>
          {updateMutation.isPending ? "Saving..." : "Save Driver Profile"}
        </Button>
      </form>
    </Card>
  );
}

const vehicleSchema = z.object({
  vehicleCategory: z.enum([
    "auto_rickshaw",
    "electric_auto",
    "shared_shuttle",
    "van",
    "cab",
  ]),
  registrationNumber: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9-]{6,20}$/, "Enter valid registration number (6-20 chars)."),
  manufacturer: z.string().trim().max(80).optional(),
  modelName: z.string().trim().max(80).optional(),
  seatingCapacity: z.coerce.number().int().min(1).max(30),
  commercialPermitDeclared: z.boolean().default(false),
});

export function DriverVehiclesPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const vehiclesQuery = useQuery({
    queryKey: ["my-vehicles", user?.id],
    queryFn: () => driverService.fetchMyVehicles(1, 50),
    enabled: Boolean(user),
  });

  const form = useForm<z.input<typeof vehicleSchema>, unknown, z.output<typeof vehicleSchema>>({
    resolver: zodResolver(vehicleSchema),
    defaultValues: {
      vehicleCategory: "auto_rickshaw",
      seatingCapacity: 3,
      commercialPermitDeclared: false,
    },
  });

  const createMutation = useMutation({
    mutationFn: driverService.registerVehicle,
    onSuccess: () => {
      form.reset({
        vehicleCategory: "auto_rickshaw",
        registrationNumber: "",
        manufacturer: "",
        modelName: "",
        seatingCapacity: 3,
        commercialPermitDeclared: false,
      });
      void queryClient.invalidateQueries({ queryKey: ["my-vehicles", user?.id] });
    },
  });

  return (
    <div className="space-y-6">
      <Alert variant="info" title="Vehicle Compliance Notice">
        Registering a vehicle creates a pending record only. Commercial passenger operation requires valid transport permits and administrator verification approval.
      </Alert>

      <Card className="space-y-4">
        <CardHeader>
          <CardTitle>Register a Vehicle</CardTitle>
        </CardHeader>

        {createMutation.isError && (
          <Alert variant="error">
            {(createMutation.error as ApiClientError).message}
          </Alert>
        )}

        <form
          onSubmit={form.handleSubmit((v) =>
            createMutation.mutate({
              vehicleCategory: v.vehicleCategory,
              registrationNumber: v.registrationNumber.toUpperCase(),
              manufacturer: v.manufacturer || undefined,
              modelName: v.modelName || undefined,
              seatingCapacity: v.seatingCapacity,
              permitInfo: {
                commercialPermitDeclared: v.commercialPermitDeclared,
              },
            })
          )}
          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
          noValidate
        >
          <div>
            <label htmlFor="veh-cat" className="block text-xs font-medium">
              Category
            </label>
            <Select id="veh-cat" {...form.register("vehicleCategory")} className="mt-1.5">
              <option value="auto_rickshaw">Auto-Rickshaw</option>
              <option value="electric_auto">Electric Auto</option>
              <option value="shared_shuttle">Shared Shuttle</option>
              <option value="van">Van</option>
              <option value="cab">Cab</option>
            </Select>
          </div>

          <div>
            <label htmlFor="veh-reg" className="block text-xs font-medium">
              Registration number
            </label>
            <Input
              id="veh-reg"
              placeholder="KA03AB1234"
              {...form.register("registrationNumber")}
              className="mt-1.5 uppercase"
            />
            {form.formState.errors.registrationNumber && (
              <p className="mt-1 text-xs text-error">
                {form.formState.errors.registrationNumber.message}
              </p>
            )}
          </div>

          <div>
            <label htmlFor="veh-cap" className="block text-xs font-medium">
              Passenger seating capacity
            </label>
            <Input
              id="veh-cap"
              type="number"
              {...form.register("seatingCapacity")}
              className="mt-1.5"
            />
          </div>

          <div>
            <label htmlFor="veh-mfg" className="block text-xs font-medium">
              Manufacturer (optional)
            </label>
            <Input
              id="veh-mfg"
              placeholder="Bajaj"
              {...form.register("manufacturer")}
              className="mt-1.5"
            />
          </div>

          <div>
            <label htmlFor="veh-model" className="block text-xs font-medium">
              Model (optional)
            </label>
            <Input
              id="veh-model"
              placeholder="RE Compact"
              {...form.register("modelName")}
              className="mt-1.5"
            />
          </div>

          <div className="flex items-end">
            <Button type="submit" className="w-full" disabled={createMutation.isPending}>
              <Plus className="h-4 w-4" />
              {createMutation.isPending ? "Registering..." : "Register Vehicle"}
            </Button>
          </div>
        </form>
      </Card>

      <Card className="space-y-3">
        <CardTitle>My Vehicles</CardTitle>
        {vehiclesQuery.isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : vehiclesQuery.isError ? (
          <ErrorState
            message={(vehiclesQuery.error as ApiClientError).message}
            onRetry={() => void vehiclesQuery.refetch()}
          />
        ) : !vehiclesQuery.data || vehiclesQuery.data.vehicles.length === 0 ? (
          <EmptyState
            title="No vehicles registered"
            description="Add your auto-rickshaw or shuttle above to submit it for verification."
          />
        ) : (
          <div className="space-y-2">
            {vehiclesQuery.data.vehicles.map((v) => (
              <div
                key={v._id}
                className="flex flex-col justify-between gap-2 rounded-xl border border-border bg-background p-4 sm:flex-row sm:items-center"
              >
                <div className="space-y-0.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-bold">
                      {v.registrationNumber}
                    </span>
                    <Badge variant={statusBadgeVariant(v.verificationStatus)}>
                      {v.verificationStatus}
                    </Badge>
                    <Badge variant="default">{v.operationalStatus}</Badge>
                  </div>
                  <p className="text-muted">
                    {v.vehicleCategory} · Seats: {v.seatingCapacity}{" "}
                    {v.manufacturer ? `· ${v.manufacturer} ${v.modelName ?? ""}` : ""}
                  </p>
                  {v.reviewInfo?.rejectionReason && (
                    <p className="text-error">
                      Rejection reason: {v.reviewInfo.rejectionReason}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

export function DriverVerificationPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const profileQuery = useQuery({
    queryKey: ["driver-profile", user?.id],
    queryFn: driverService.fetchMyDriverProfile,
    enabled: Boolean(user),
  });

  const submitMutation = useMutation({
    mutationFn: driverService.submitDriverVerification,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["driver-profile", user?.id] });
    },
  });

  if (!user || profileQuery.isLoading || !profileQuery.data) {
    return <Skeleton className="h-48 w-full" />;
  }
  if (profileQuery.isError) {
    return (
      <ErrorState
        message={(profileQuery.error as ApiClientError).message}
        onRetry={() => void profileQuery.refetch()}
      />
    );
  }

  const profile = profileQuery.data!;

  return (
    <div className="space-y-6">
      <Card className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <div className="flex items-center gap-2">
            <ClipboardCheck className="h-5 w-5 text-primary" />
            <h1 className="text-xl font-bold">Driver Verification Application</h1>
          </div>
          <p className="mt-1 text-xs text-muted">
            Upload supporting verification files, then submit your profile for administrator review.
          </p>
          {profile.reviewInfo?.rejectionReason && (
            <p className="mt-1 text-xs text-error">
              Previous rejection reason: {profile.reviewInfo.rejectionReason}
            </p>
          )}
        </div>

        <div className="flex items-center gap-3">
          <Badge variant={statusBadgeVariant(profile.verificationStatus)}>
            {profile.verificationStatus}
          </Badge>
          {profile.verificationStatus !== "approved" &&
            profile.verificationStatus !== "suspended" && (
              <Button
                onClick={() => submitMutation.mutate()}
                disabled={submitMutation.isPending}
              >
                {submitMutation.isPending
                  ? "Submitting..."
                  : profile.verificationStatus === "rejected"
                    ? "Resubmit for Review"
                    : "Submit for Review"}
              </Button>
            )}
        </div>
      </Card>

      {submitMutation.isError && (
        <Alert variant="error">
          {(submitMutation.error as ApiClientError).message}
        </Alert>
      )}
      {submitMutation.isSuccess && (
        <Alert variant="success">{submitMutation.data.message}</Alert>
      )}

      <DocumentUploadPanel
        entityType="driver"
        entityId={profile._id}
        allowedCategories={[
          { value: "driving_license", label: "Driving Licence" },
          { value: "vehicle_rc", label: "Vehicle RC" },
          { value: "commercial_permit", label: "Commercial Permit" },
          { value: "insurance_certificate", label: "Insurance Certificate" },
          { value: "vehicle_photo", label: "Vehicle Photo" },
        ]}
      />
    </div>
  );
}

export function DriverPreviewPage({
  section,
}: {
  section: "demand" | "positioning" | "rides" | "earnings";
}) {
  if (section === "demand") {
    return <DriverDemandIntelligenceView />;
  }
  if (section === "positioning") {
    return <DriverPositioningPage />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-5 w-5 text-secondary" />
          <h1 className="text-2xl font-bold capitalize">
            Driver {section} (Planned Future Module)
          </h1>
        </div>
        <Badge variant="simulated">Planned Future Phase</Badge>
      </div>

      <Alert variant="warning" title="Engine Not Active">
        Live ride acceptance (Phase 8) and driver earnings analytics (Phase 11) are not operational in Phase 6. Visit Positioning or Demand Intelligence for live simulated station guidance.
      </Alert>

      <DriverCorridorReferenceCard />
    </div>
  );
}

function demandCategoryBadge(category: string) {
  if (category === "surge") return "error" as const;
  if (category === "high") return "warning" as const;
  if (category === "moderate") return "primary" as const;
  if (category === "low") return "success" as const;
  return "simulated" as const;
}

function DriverDemandIntelligenceView() {
  const { user } = useAuth();
  const [selectedCode, setSelectedCode] = useState("IDN");
  const [horizon, setHorizon] = useState<5 | 15 | 30>(15);
  const [viewMode, setViewMode] = useState<"list" | "map">("list");

  const profileQ = useQuery({
    queryKey: ["driver-profile", user?.id],
    queryFn: driverService.fetchMyDriverProfile,
    enabled: Boolean(user),
  });
  const stationsQ = useQuery({
    queryKey: ["driver-demand-stations"],
    queryFn: () => metroService.fetchMetroStations({ limit: 50 }),
  });
  const corridorFcQ = useQuery({
    queryKey: ["driver-corridor-forecast", horizon],
    queryFn: () => forecastService.fetchCorridorForecast(horizon),
  });
  const stationFcQ = useQuery({
    queryKey: ["driver-station-forecast", selectedCode],
    queryFn: () => forecastService.fetchStationForecast(selectedCode),
    enabled: Boolean(selectedCode),
  });

  const stations = stationsQ.data?.stations ?? [];
  const corridorForecasts = corridorFcQ.data?.forecasts ?? [];
  const demandByStationCode = useMemo(() => {
    const map: Record<string, StationForecastDTO> = {};
    for (const fc of corridorForecasts) {
      map[fc.stationCode] = fc;
    }
    return map;
  }, [corridorForecasts]);

  const selectedStation = stations.find((s) => s.stationCode === selectedCode);
  const stationHorizons = stationFcQ.data?.forecasts ?? [];
  const chartData = stationHorizons.map((h) => ({
    horizonLabel: `Next ${h.horizonMinutes}m (Cumulative)`,
    expectedRequests: h.expectedRequests ?? 0,
    lowerBound: h.lowerBound ?? 0,
    upperBound: h.upperBound ?? 0,
  }));

  const isUnavailable =
    corridorFcQ.data?.status === "unavailable" || stationFcQ.data?.status === "unavailable";
  const isStale = corridorFcQ.data?.staleFallback || stationFcQ.data?.staleFallback;
  const activeMode = corridorFcQ.data?.dataMode ?? stationFcQ.data?.dataMode ?? "SIMULATED";

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold">Driver Demand Intelligence</h1>
          <p className="text-xs text-muted">
            Station-level cumulative expected new ride requests across the Indiranagar–Whitefield Purple Line.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={activeMode === "SIMULATED" ? "simulated" : "success"}>
            Mode: {activeMode}
          </Badge>
          {profileQ.data && (
            <Badge
              variant={
                profileQ.data.verificationStatus === "approved" ? "success" : "warning"
              }
            >
              Account: {profileQ.data.verificationStatus}
            </Badge>
          )}
        </div>
      </div>

      {profileQ.data && profileQ.data.verificationStatus !== "approved" && (
        <Alert variant="warning" title="General Corridor Preview (Verification Pending)">
          Operational positioning recommendations and dispatch remain locked until administrator approval, but you can inspect general station demand patterns below.
        </Alert>
      )}

      {activeMode === "SIMULATED" && (
        <Alert
          variant="warning"
          title="SIMULATED FORECAST DATA — NOT REAL BENGALURU DEMAND"
        >
          Models currently run in simulated dev/demo mode trained on synthetic Poisson-Gamma demand observations. No real passenger demand or guaranteed earnings are represented.
        </Alert>
      )}

      {isStale && (
        <Alert variant="warning" title="Stale Cached Forecast Shown">
          ML inference is temporarily degraded; displaying previously persisted forecast snapshots clearly marked stale.
        </Alert>
      )}

      {isUnavailable && (
        <ErrorState
          message={
            corridorFcQ.data?.unavailableReason ??
            "Forecasting service is currently unavailable. Phase 4 station schedules remain accessible."
          }
          onRetry={() => {
            void corridorFcQ.refetch();
            void stationFcQ.refetch();
          }}
        />
      )}

      {/* Horizon & View Mode Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {([5, 15, 30] as const).map((h) => (
            <Button
              key={h}
              type="button"
              size="sm"
              variant={horizon === h ? "primary" : "outline"}
              onClick={() => setHorizon(h)}
            >
              Next {h} min
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant={viewMode === "list" ? "primary" : "outline"}
            onClick={() => setViewMode("list")}
          >
            List View (Low Data)
          </Button>
          <Button
            type="button"
            size="sm"
            variant={viewMode === "map" ? "primary" : "outline"}
            disabled={lowData()} onClick={() => setViewMode("map")}
          >
            Map Overlay
          </Button>
        </div>
      </div>

      {corridorFcQ.isLoading ? (
        <Skeleton className="h-48 w-full" />
      ) : corridorFcQ.isError ? (
        <ErrorState
          message={(corridorFcQ.error as ApiClientError).message}
          onRetry={() => void corridorFcQ.refetch()}
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            {viewMode === "map" && (
              <Suspense fallback={<Skeleton className="h-[380px] w-full" />}>
                <CorridorMap
                  stations={stations}
                  demandByStationCode={demandByStationCode}
                  selectedStationId={selectedCode}
                  onSelectStation={setSelectedCode}
                />
              </Suspense>
            )}

            <div className="grid gap-2.5 sm:grid-cols-2">
              {corridorForecasts.map((fc) => {
                const isSelected = fc.stationCode === selectedCode;
                return (
                  <button
                    key={`${fc.stationCode}-${fc.horizonMinutes}`}
                    type="button"
                    onClick={() => setSelectedCode(fc.stationCode)}
                    className={`rounded-xl border p-3.5 text-left transition-colors ${
                      isSelected
                        ? "border-primary bg-primary/10"
                        : "border-border bg-surface hover:border-primary/40"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold">
                        #{fc.corridorOrder} {fc.stationName} ({fc.stationCode})
                      </span>
                      <Badge variant={demandCategoryBadge(fc.demandCategory)}>
                        {fc.demandCategory}
                      </Badge>
                    </div>
                    <p className="mt-1.5 text-xs">
                      {fc.expectedRequests !== null
                        ? `${fc.expectedRequests.toFixed(1)} expected req`
                        : "Unavailable"}{" "}
                      {fc.lowerBound !== null && fc.upperBound !== null && (
                        <span className="text-[11px] text-muted">
                          (range {fc.lowerBound.toFixed(1)}–{fc.upperBound.toFixed(1)})
                        </span>
                      )}
                    </p>
                    <p className="mt-1 text-[10px] text-muted">
                      {fc.dataMode} · {fc.freshnessStatus} · Cumulative {fc.horizonMinutes}m
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Selected Station Multi-Horizon Detail & Chart */}
          <Card className="h-fit space-y-4">
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <Badge variant={activeMode === "SIMULATED" ? "simulated" : "success"}>
                  {activeMode} Horizon Breakdown
                </Badge>
                <span className="font-mono text-[11px] text-muted">{selectedCode}</span>
              </div>
              <CardTitle className="mt-1">
                {selectedStation?.canonicalName ?? selectedCode}
              </CardTitle>
              {stationFcQ.data && (
                <p className="text-[11px] text-muted">
                  As of: {formatIstDateTime(stationFcQ.data.originUtc)}
                </p>
              )}
            </CardHeader>

            {stationFcQ.isLoading ? (
              <Skeleton className="h-44 w-full" />
            ) : stationHorizons.length > 0 && !isUnavailable ? (
              <div className="space-y-4 text-xs">
                <div className="h-48 w-full">
{!lowData()&&<Suspense fallback={null}><DemandChart chartData={chartData} activeMode={activeMode}/></Suspense>}
                </div>

                <ul className="space-y-1.5">
                  {stationHorizons.map((h) => (
                    <li
                      key={h.horizonMinutes}
                      className="flex items-center justify-between rounded-lg border border-border bg-background px-2.5 py-1.5"
                    >
                      <span>Cumulative Next {h.horizonMinutes}m</span>
                      <span className="font-semibold">
                        {h.expectedRequests?.toFixed(1) ?? "—"} [
                        {h.lowerBound?.toFixed(1) ?? "—"}–{h.upperBound?.toFixed(1) ?? "—"}]
                      </span>
                    </li>
                  ))}
                </ul>

                {stationHorizons[0]?.explanationDrivers?.length > 0 && (
                  <div className="rounded-lg border border-border bg-background p-3">
                    <p className="font-semibold">Key Model Drivers</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] text-muted">
                      {stationHorizons[0].explanationDrivers.map((d) => (
                        <li key={d}>{d}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <p className="text-[10px] text-muted">
                  Model: {stationHorizons[0]?.modelVersion ?? "—"} ({stationHorizons[0]?.algorithm ?? "—"}) · Quality: {stationHorizons[0]?.dataQualityStatus ?? "—"} · Supply data pending Phase 6.
                </p>
              </div>
            ) : (
              <p className="text-xs text-muted">
                No valid horizon estimate available right now.
              </p>
            )}
          </Card>
        </div>
      )}

      <DriverCorridorReferenceCard />
    </div>
  );
}

function DriverCorridorReferenceCard() {
  const [selectedCode, setSelectedCode] = useState("IDN");
  const stationsQ = useQuery({
    queryKey: ["driver-preview-stations"],
    queryFn: () => metroService.fetchMetroStations({ limit: 50 }),
  });
  const arrivalsQ = useQuery({
    queryKey: ["driver-preview-arrivals", selectedCode],
    queryFn: () =>
      metroService.fetchStationArrivals({
        stationIdOrCode: selectedCode,
        direction: "eastbound_whitefield",
        horizonMinutes: 45,
      }),
    enabled: Boolean(selectedCode),
  });
  const zonesQ = useQuery({
    queryKey: ["driver-preview-zones", selectedCode],
    queryFn: () => metroService.fetchStationPickupZones(selectedCode, true),
    enabled: Boolean(selectedCode),
  });

  const stations = stationsQ.data?.stations ?? [];
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <CardTitle className="text-sm">
            Verified Corridor Station &amp; Pickup Bay Reference
          </CardTitle>
          <p className="text-xs text-muted">
            Live Phase 4 station schedule windows and designated pickup-zone guidance (no automated positioning dispatch yet).
          </p>
        </div>
        <Badge variant="success">Phase 4 Live Data</Badge>
      </div>
      <div className="max-w-xs">
        <Select
          aria-label="Inspect Purple Line station"
          value={selectedCode}
          onChange={(e) => setSelectedCode(e.target.value)}
        >
          {stations.map((s) => (
            <option key={s.stationCode} value={s.stationCode}>
              {s.corridorOrder}. {s.canonicalName} ({s.stationCode})
            </option>
          ))}
        </Select>
      </div>
      {arrivalsQ.data && (
        <div className="rounded-lg border border-border bg-background p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">
              Eastbound Schedule ({arrivalsQ.data.serviceDayType})
            </span>
            <Badge variant="primary">{arrivalsQ.data.provenance.dataMode}</Badge>
          </div>
          <p className="mt-1 text-[11px] text-muted">
            {arrivalsQ.data.serviceStatusNote}
          </p>
        </div>
      )}
      {zonesQ.data && (
        <div className="space-y-1.5 text-xs">
          <p className="font-semibold">
            Pickup Zones at {selectedCode} ({zonesQ.data.pickupZones.length})
          </p>
          {zonesQ.data.pickupZones.map((z) => (
            <div
              key={z.zoneCode}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2"
            >
              <span>
                {z.name} ({z.zoneCode})
              </span>
              <Badge
                variant={
                  z.reviewStatus === "field_verified" ? "success" : "warning"
                }
              >
                {z.reviewStatus}
              </Badge>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
