import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "@/context/AuthContext";
import { ThemeProvider } from "@/context/ThemeContext";
import { AdminForecastPage } from "@/pages/admin/AdminForecastPage";
import { AdminVerificationQueuePage } from "@/pages/admin/AdminPages";
import { DriverHomePage, DriverPreviewPage } from "@/pages/driver/DriverPages";
import { AdminPositioningPage } from "@/pages/admin/AdminPositioningPage";
import { AdminPoolingPage } from "@/pages/admin/AdminPoolingPage";
import { AdminRidesPage } from "@/pages/admin/AdminRidesPage";
import { AdminCommutesPage } from "@/pages/admin/AdminCommutesPage";
import { AdminDisruptionsPage } from "@/pages/admin/AdminDisruptionsPage";
import { AdminAnalyticsPage } from "@/pages/admin/AdminAnalyticsPage";
import { DriverAnalyticsPage } from "@/pages/driver/DriverAnalyticsPage";
import { OperatorAnalyticsPage } from "@/pages/operator/OperatorAnalyticsPage";
import { CorridorDisruptionBanner } from "@/components/disruptions/CorridorDisruptionBanner";
import { DriverPositioningPage } from "@/pages/driver/DriverPositioningPage";
import { OperatorMembersPage } from "@/pages/operator/OperatorPages";
import { PassengerNotificationsPage } from "@/pages/passenger/PassengerNotificationsPage";
import { PassengerCommutesPage } from "@/pages/passenger/PassengerCommutesPage";
import { PassengerStationsPage } from "@/pages/passenger/PassengerPages";
import { PassengerPoolingPage } from "@/pages/passenger/PassengerPoolingPage";
import * as adminService from "@/services/adminService";
import * as authService from "@/services/authService";
import * as driverService from "@/services/driverService";
import * as forecastService from "@/services/forecastService";
import * as metroService from "@/services/metroService";
import * as operatorService from "@/services/operatorService";
import * as positioningService from "@/services/positioningService";
import * as poolingService from "@/services/poolingService";
import * as ridesService from "@/services/ridesService";
import * as commutesService from "@/services/commutesService";
import * as disruptionsService from "@/services/disruptionsService";
import * as analyticsService from "@/services/analyticsService";

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <ThemeProvider>
      <QueryClientProvider client={qc}>
        <AuthProvider>
          <MemoryRouter
          >
            {ui}
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

describe("Phase 3 Role Workspaces & Honest Preview Boundaries", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    document.cookie = "mp_session_hint=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
    vi.spyOn(authService, "fetchCsrfToken").mockResolvedValue("csrf-1");
    vi.spyOn(disruptionsService, "fetchCorridorDisruptionOverview").mockResolvedValue({
      corridorId: "purple-indiranagar-whitefield",
      asOfUtc: "2026-12-09T10:00:00.000Z",
      policyVersion: "disruption-policy-sim-v1.0",
      realFeedStatus: {
        corridorKnowledgeStatus: "unknown",
        liveFeedAuthorizedAndHealthy: false,
        explanation:
          "No live official BMRCL real-time service alert feed is connected. Real-world corridor status is UNKNOWN outside reviewed informational notices.",
        expiredUnconfirmedCount: 0,
      },
      informationalRealNotices: [],
      simulatedActiveDisruptions: [],
      sources: [],
    });
    vi.spyOn(disruptionsService, "fetchDriverDisruptionAdvisories").mockResolvedValue({
      dataMode: "SIMULATED",
      isSimulated: true,
      activeCommitmentAdvisory: null,
      impactedPendingOffersCount: 0,
      simulatedActiveDisruptions: [],
      informationalRealNotices: [],
      realFeedStatus: {
        corridorKnowledgeStatus: "unknown",
        liveFeedAuthorizedAndHealthy: false,
        explanation: "Unknown real status.",
        expiredUnconfirmedCount: 0,
      },
      disclaimer: "SIMULATED only",
    });
  });

  it("renders Phase 4 verified corridor stations, arrival provenance, and nearby out-of-corridor handling", async () => {
    vi.spyOn(authService, "refreshSession").mockRejectedValueOnce(new Error("no"));
    vi.spyOn(metroService, "fetchCorridorGeo").mockResolvedValue({
      corridor: {
        corridorId: "purple-indiranagar-whitefield",
        name: "Namma Metro Purple Line (Indiranagar – Whitefield Pilot)",
        line: "purple",
        stationCount: 2,
        note: "Schematic line",
      },
      stationCount: 2,
      stations: [],
      schematicGeometry: { type: "LineString", coordinates: [[77.6386, 12.9783], [77.7289, 12.9873]] },
      geometryType: "schematic_station_to_station",
      geometryDisclaimer: "Schematic",
      provenance: {
        dataMode: "SCHEDULED",
        sourceType: "community_derived_odbl",
        authority: "BMRCL",
        providerId: "vonter-bmrcl-gtfs-odbl",
        datasetVersion: "20261205",
        sourceReference: "gtfs",
        observationTimestampUtc: null,
        ingestionTimestampUtc: "2026-12-08T03:30:00.000Z",
        effectiveServicePeriod: "20261205-20271205",
        freshnessStatus: "fresh",
        expiresAtUtc: null,
        qualityFlags: [],
        availabilityStatus: "available",
      },
    });
    vi.spyOn(metroService, "fetchMetroDataStatus").mockResolvedValue({
      configuredMode: "SIMULATED",
      effectiveMode: "SIMULATED",
      fallbackActive: false,
      fallbackFromMode: null,
      fallbackReason: null,
      serverTimeUtc: "2026-12-08T03:30:00.000Z",
      serverTimeIst: "2026-12-08 09:00 IST",
      serviceDayTypeIst: "weekday",
      providers: [],
      datasetMetadata: {
        sourceId: "vonter-bmrcl-gtfs-odbl",
        publisher: "Vonter",
        authority: "BMRCL",
        license: "ODbL-1.0",
        feedVersion: "20261205",
        feedStartDate: "20261205",
        feedEndDate: "20271205",
        limitations: [],
      },
      databaseCounts: {
        stations: 16,
        reviewedOrApprovedStations: 16,
        pickupZonesByReviewStatus: { candidate: 16 },
        arrivalRecordsByMode: {},
      },
    });
    vi.spyOn(metroService, "fetchMetroStations").mockResolvedValue({
      stations: [
        {
          id: "st-1",
          stationCode: "IDN",
          canonicalName: "Indiranagar",
          kannadaName: "ಇಂದಿರಾನಗರ",
          aliases: ["CMH Road"],
          line: "purple",
          corridorId: "purple-indiranagar-whitefield",
          corridorOrder: 1,
          isCorridorEndpoint: true,
          isLineTerminus: false,
          location: { type: "Point", coordinates: [77.6386, 12.9783] },
          coordinatePrecision: "gtfs",
          operationalStatus: "operational",
          entrances: [],
          eastboundOffsetSecondsFromIdn: 0,
          westboundOffsetSecondsFromWhtm: 2100,
          sourceRef: "gtfs",
          datasetVersion: "20261205",
          reviewState: "reviewed",
          version: 1,
          lastVerifiedAtUtc: "2026-12-08T00:00:00.000Z",
          pickupZoneSummary: { totalEligibleZones: 1, fieldVerifiedZones: 0 },
        },
        {
          id: "st-13",
          stationCode: "ITPL",
          canonicalName: "Pattandur Agrahara",
          kannadaName: null,
          aliases: ["ITPL"],
          line: "purple",
          corridorId: "purple-indiranagar-whitefield",
          corridorOrder: 13,
          isCorridorEndpoint: false,
          isLineTerminus: false,
          location: { type: "Point", coordinates: [77.7376, 12.9875] },
          coordinatePrecision: "gtfs",
          operationalStatus: "operational",
          entrances: [],
          eastboundOffsetSecondsFromIdn: 1700,
          westboundOffsetSecondsFromWhtm: 400,
          sourceRef: "gtfs",
          datasetVersion: "20261205",
          reviewState: "reviewed",
          version: 1,
          lastVerifiedAtUtc: "2026-12-08T00:00:00.000Z",
          pickupZoneSummary: { totalEligibleZones: 1, fieldVerifiedZones: 0 },
        },
      ],
      pagination: { page: 1, limit: 50, total: 2, totalPages: 1 },
      provenance: {
        dataMode: "SCHEDULED",
        sourceType: "community_derived_odbl",
        authority: "BMRCL",
        providerId: "vonter-bmrcl-gtfs-odbl",
        datasetVersion: "20261205",
        sourceReference: "gtfs",
        observationTimestampUtc: null,
        ingestionTimestampUtc: "2026-12-08T03:30:00.000Z",
        effectiveServicePeriod: "20261205-20271205",
        freshnessStatus: "fresh",
        expiresAtUtc: null,
        qualityFlags: [],
        availabilityStatus: "available",
      },
    });
    vi.spyOn(metroService, "fetchStationArrivals").mockResolvedValue({
      stationCode: "IDN",
      stationName: "Indiranagar",
      direction: "eastbound_whitefield",
      serviceDateIst: "2026-12-08",
      serviceDayType: "weekday",
      inServiceHours: true,
      serviceStatusNote: "Published weekday headway ~4 min.",
      publishedHeadwaySeconds: 240,
      publishedWindowIst: "07:56–09:21 IST",
      arrivals: [
        {
          arrivalTimeUtc: "2026-12-08T03:34:00.000Z",
          arrivalTimeIst: "09:04:00 IST",
          minutesUntil: 4,
          dataMode: "ESTIMATED",
          isEstimated: true,
          method: "headway_band_interpolation",
          uncertaintyMinutes: 2,
        },
      ],
      provenance: {
        dataMode: "SCHEDULED",
        sourceType: "community_derived_odbl",
        authority: "BMRCL",
        providerId: "vonter-bmrcl-gtfs-odbl",
        datasetVersion: "20261205",
        sourceReference: "gtfs",
        observationTimestampUtc: null,
        ingestionTimestampUtc: "2026-12-08T03:30:00.000Z",
        effectiveServicePeriod: "20261205-20271205",
        freshnessStatus: "fresh",
        expiresAtUtc: null,
        qualityFlags: [],
        availabilityStatus: "available",
      },
    });
    vi.spyOn(metroService, "fetchStationPickupZones").mockResolvedValue({
      stationCode: "IDN",
      canonicalName: "Indiranagar",
      includeCandidates: true,
      pickupZones: [
        {
          id: "pz-1",
          zoneCode: "PZ-IDN-01",
          stationId: "st-1",
          stationCode: "IDN",
          name: "Indiranagar Entrance A Auto Bay",
          entranceReference: "Entrance A",
          location: { type: "Point", coordinates: [77.6384, 12.9784] },
          suggestedPickupType: "mixed_last_mile",
          vehicleSuitability: ["auto_rickshaw", "shared_shuttle"],
          capacity: null,
          reviewStatus: "candidate",
          operationalStatus: "candidate",
          provenance: "osm_seed",
          sourceRef: "osm",
          datasetVersion: "20261205",
        },
      ],
      disclaimer: "Candidate zone",
    });
    vi.spyOn(forecastService, "fetchStationForecast").mockResolvedValue({
      status: "available",
      stationCode: "IDN",
      stationName: "Indiranagar",
      corridorOrder: 1,
      dataMode: "SIMULATED",
      originUtc: "2026-12-08T03:30:00.000Z",
      asOfUtc: "2026-12-08T03:30:00.000Z",
      cached: false,
      staleFallback: false,
      unavailableReason: null,
      forecasts: [
        {
          stationCode: "IDN",
          stationName: "Indiranagar",
          corridorOrder: 1,
          location: { type: "Point", coordinates: [77.6386, 12.9783] },
          horizonMinutes: 15,
          originUtc: "2026-12-08T03:30:00.000Z",
          targetWindowEndUtc: "2026-12-08T03:45:00.000Z",
          expectedRequests: 6.4,
          lowerBound: 4.0,
          upperBound: 9.2,
          unit: "expected_new_ride_requests",
          demandCategory: "moderate",
          dataMode: "SIMULATED",
          dataQualityStatus: "complete",
          freshnessStatus: "fresh",
          modelVersion: "mp-sim-v1",
          algorithm: "hist_gbdt",
          datasetId: "ds-1",
          featureSchemaVersion: "1.0.0",
          sourceRefs: ["sim"],
          explanationDrivers: ["Historical slot"],
          intervalAvailable: true,
          computedAtUtc: "2026-12-08T03:30:00.000Z",
          validUntilUtc: "2026-12-08T03:35:00.000Z",
          cached: false,
        },
      ],
    });

    wrap(<PassengerStationsPage />);

    await waitFor(() => {
      expect(screen.getByText(/Metro Data Mode: SIMULATED/i)).toBeInTheDocument();
      expect(screen.getByText(/13\. Pattandur Agrahara \(ITPL\)/i)).toBeInTheDocument();
      expect(screen.getByText(/09:04:00 IST/i)).toBeInTheDocument();
      expect(screen.getByText(/Indiranagar Entrance A Auto Bay/i)).toBeInTheDocument();
    });
  });

  it("renders DriverHomePage onboarding progress and locked notice for unverified driver", async () => {
    document.cookie = "mp_session_hint=1; path=/";
    vi.spyOn(authService, "refreshSession").mockResolvedValueOnce({
      user: {
        id: "drv-u1",
        fullName: "Kiran Auto",
        email: "kiran@example.com",
        phone: null,
        role: "driver",
        status: "active",
        emailVerified: false,
        phoneVerified: false,
        profileImageRef: null,
        preferredLanguage: "en",
        lastLoginAtUtc: null,
        createdAt: "2026-12-08T00:00:00.000Z",
        updatedAt: "2026-12-08T00:00:00.000Z",
      },
      accessToken: "tok",
      csrfToken: "csrf",
    });
    vi.spyOn(driverService, "fetchMyDriverProfile").mockResolvedValueOnce({
      _id: "dp-1",
      userId: "drv-u1",
      driverCategory: "auto_rickshaw",
      drivingExperienceYears: 4,
      licenseNumberMasked: null,
      verificationStatus: "pending",
      documentIds: [],
      preferredStations: [],
      preferredZones: [],
      activeVehicleId: null,
      operatorId: null,
      availabilityStatus: "offline",
      restrictions: [],
      createdAt: "2026-12-08T00:00:00.000Z",
      updatedAt: "2026-12-08T00:00:00.000Z",
    });
    vi.spyOn(driverService, "fetchMyVehicles").mockResolvedValueOnce({
      vehicles: [],
      pagination: { page: 1, limit: 20, total: 0 },
    });
    vi.spyOn(driverService, "fetchMyVerificationDocuments").mockResolvedValueOnce({
      documents: [],
      pagination: { page: 1, limit: 20, total: 0 },
    });

    wrap(<DriverHomePage />);
    await waitFor(() => {
      expect(
        screen.getByText(/Operational Capabilities Locked Until Verification Approval/i)
      ).toBeInTheDocument();
    });
  });

  it("gates member invitations for unverified operators", async () => {
    document.cookie = "mp_session_hint=1; path=/";
    vi.spyOn(authService, "refreshSession").mockResolvedValueOnce({
      user: {
        id: "op-u1",
        fullName: "Op Lead",
        email: "op@example.com",
        phone: null,
        role: "operator",
        status: "active",
        emailVerified: true,
        phoneVerified: false,
        profileImageRef: null,
        preferredLanguage: "en",
        lastLoginAtUtc: null,
        createdAt: "2026-12-08T00:00:00.000Z",
        updatedAt: "2026-12-08T00:00:00.000Z",
      },
      accessToken: "tok",
      csrfToken: "csrf",
    });
    vi.spyOn(operatorService, "fetchMyOperators").mockResolvedValueOnce({
      operators: [
        {
          _id: "op-1",
          organizationCode: "wf-shuttle",
          organizationName: "Whitefield Shuttles",
          ownerUserId: "op-u1",
          operatorCategory: "shuttle_fleet",
          contactEmail: "op@example.com",
          operatingRegions: ["indiranagar-whitefield"],
          verificationStatus: "pending",
          operationalStatus: "inactive",
          createdAt: "2026-12-08T00:00:00.000Z",
          updatedAt: "2026-12-08T00:00:00.000Z",
        },
      ],
      memberships: [
        {
          _id: "mem-1",
          operatorId: "op-1",
          userId: "op-u1",
          membershipRole: "owner",
          status: "active",
          permissions: ["manage_members"],
          invitedAtUtc: "2026-12-08T00:00:00.000Z",
        },
      ],
    });
    vi.spyOn(operatorService, "fetchOperatorMembers").mockResolvedValueOnce({
      members: [],
      pagination: { page: 1, limit: 10, total: 0 },
    });

    wrap(<OperatorMembersPage />);
    await waitFor(() => {
      expect(screen.getByText(/Invitations Restricted/i)).toBeInTheDocument();
    });
  });

  it("requires rejection reason before confirming admin rejection", async () => {
    vi.spyOn(authService, "refreshSession").mockRejectedValueOnce(new Error("no"));
    vi.spyOn(adminService, "fetchAdminDrivers").mockResolvedValueOnce({
      drivers: [
        {
          _id: "drv-1",
          userId: {
            _id: "u-2",
            fullName: "Ravi Auto",
            email: "ravi@example.com",
            status: "active",
          },
          driverCategory: "auto_rickshaw",
          verificationStatus: "under_review",
          documentIds: [],
          updatedAt: "2026-12-08T00:00:00.000Z",
        },
      ],
      pagination: { page: 1, limit: 10, total: 1 },
    });

    wrap(<AdminVerificationQueuePage queueType="drivers" />);
    await waitFor(() => {
      expect(screen.getByText(/Ravi Auto/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /^Review$/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Reject$/i }));

    const confirmBtn = screen.getByRole("button", { name: /Confirm Decision/i });
    expect(confirmBtn).toBeDisabled();
  });

  it("renders DriverDemandIntelligenceView with SIMULATED banner and handles unavailable state without fake zeros", async () => {
    vi.spyOn(authService, "refreshSession").mockRejectedValueOnce(new Error("no"));
    vi.spyOn(metroService, "fetchMetroStations").mockResolvedValue({
      stations: [],
      pagination: { page: 1, limit: 50, total: 0, totalPages: 1 },
      provenance: {
        dataMode: "SCHEDULED",
        sourceType: "community_derived_odbl",
        authority: "BMRCL",
        providerId: "vonter-bmrcl-gtfs-odbl",
        datasetVersion: "20261205",
        sourceReference: "gtfs",
        observationTimestampUtc: null,
        ingestionTimestampUtc: "2026-12-08T03:30:00.000Z",
        effectiveServicePeriod: "20261205-20271205",
        freshnessStatus: "fresh",
        expiresAtUtc: null,
        qualityFlags: [],
        availabilityStatus: "available",
      },
    });
    vi.spyOn(forecastService, "fetchCorridorForecast").mockResolvedValue({
      status: "unavailable",
      corridorId: "purple-indiranagar-whitefield",
      dataMode: "SIMULATED",
      originUtc: "2026-12-08T03:30:00.000Z",
      asOfUtc: "2026-12-08T03:30:00.000Z",
      cached: false,
      staleFallback: false,
      unavailableReason: "ML FastAPI offline in test",
      forecasts: [],
    });
    vi.spyOn(forecastService, "fetchStationForecast").mockResolvedValue({
      status: "unavailable",
      stationCode: "IDN",
      stationName: "Indiranagar",
      corridorOrder: 1,
      dataMode: "SIMULATED",
      originUtc: "2026-12-08T03:30:00.000Z",
      asOfUtc: "2026-12-08T03:30:00.000Z",
      cached: false,
      staleFallback: false,
      unavailableReason: "ML FastAPI offline in test",
      forecasts: [],
    });

    wrap(<DriverPreviewPage section="demand" />);
    await waitFor(() => {
      expect(screen.getByText(/SIMULATED FORECAST DATA — NOT REAL BENGALURU DEMAND/i)).toBeInTheDocument();
      expect(screen.getByText(/ML FastAPI offline in test/i)).toBeInTheDocument();
    });
  });

  it("renders AdminForecastPage with simulated promotion block and validation metrics", async () => {
    vi.spyOn(authService, "refreshSession").mockRejectedValueOnce(new Error("no"));
    vi.spyOn(forecastService, "fetchAdminForecastModels").mockResolvedValue({
      systemStatus: {
        allowedDataMode: "SIMULATED",
        realOperationalActive: false,
        simulatedDemoActive: true,
        mlServiceReachable: true,
        mlReadiness: {
          ready: true,
          active_mode: "SIMULATED",
          real_model_loaded: false,
          simulated_model_loaded: true,
          active_model_version: "mp-sim-1",
          active_algorithm: "hist_gbdt",
          feature_schema_version: "1.0.0",
          unavailable_reason: null,
        },
        mlError: null,
        observations: { realCount: 0, simulatedCount: 1000 },
        cachedForecastRecords: 48,
        registeredModelsCount: 1,
        phase6ReadinessNote: "Supply engine pending Phase 6",
      },
      registryPointers: {
        activeRealVersion: null,
        activeSimulatedVersion: "mp-sim-1",
      },
      models: [
        {
          _id: "m-1",
          modelVersion: "mp-sim-1",
          algorithm: "hist_gbdt",
          dataMode: "SIMULATED",
          datasetId: "ds-1",
          featureSchemaVersion: "1.0.0",
          artifactSha256: "deadbeef12345678",
          status: "active",
          realOperationalEligible: false,
          metricsSummary: {
            selectionReason: "Selected hist_gbdt over baseline",
            selectedTestByHorizon: {
              "15": {
                sampleCount: 57060,
                coverageRate: 0.8858,
                mae: 3.1068,
                rmse: 4.7696,
                wape: 0.3956,
                signedBias: -0.0115,
              },
            },
          },
          registeredAtUtc: "2026-12-08T13:44:54.000Z",
        },
      ],
    });
    vi.spyOn(forecastService, "fetchAdminForecastDataQuality").mockResolvedValue({
      observationBreakdown: [],
      cachedForecastBreakdown: [],
      recentForecastAudits: [],
    });

    wrap(<AdminForecastPage />);
    await waitFor(() => {
      expect(screen.getByText(/Real Operational Forecasting: BLOCKED \/ INACTIVE/i)).toBeInTheDocument();
      expect(screen.getByText(/Blocked from REAL operational promotion/i)).toBeInTheDocument();
      expect(screen.getByText(/3\.1068 req/i)).toBeInTheDocument();
    });
  });

  it("renders DriverPositioningPage with readiness checklist, SIMULATED banner, and explainable recommendations", async () => {
    vi.spyOn(authService, "refreshSession").mockRejectedValueOnce(new Error("no"));
    vi.spyOn(metroService, "fetchMetroStations").mockResolvedValue({
      stations: [
        {
          id: "st-1",
          stationCode: "IDN",
          canonicalName: "Indiranagar",
          kannadaName: null,
          aliases: [],
          line: "purple",
          corridorId: "purple-indiranagar-whitefield",
          corridorOrder: 1,
          isCorridorEndpoint: true,
          isLineTerminus: false,
          location: { type: "Point", coordinates: [77.6386, 12.9783] },
          coordinatePrecision: "gtfs",
          operationalStatus: "operational",
          entrances: [],
          eastboundOffsetSecondsFromIdn: 0,
          westboundOffsetSecondsFromWhtm: 2100,
          sourceRef: "gtfs",
          datasetVersion: "20261205",
          reviewState: "reviewed",
          version: 1,
          lastVerifiedAtUtc: "2026-12-08T00:00:00.000Z",
          pickupZoneSummary: { totalEligibleZones: 1, fieldVerifiedZones: 0 },
        },
      ],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
      provenance: {
        dataMode: "SCHEDULED",
        sourceType: "community_derived_odbl",
        authority: "BMRCL",
        providerId: "vonter",
        datasetVersion: "20261205",
        sourceReference: "gtfs",
        observationTimestampUtc: null,
        ingestionTimestampUtc: "2026-12-08T03:30:00.000Z",
        effectiveServicePeriod: "2026",
        freshnessStatus: "fresh",
        expiresAtUtc: null,
        qualityFlags: [],
        availabilityStatus: "available",
      },
    });
    vi.spyOn(positioningService, "fetchCorridorSupply").mockResolvedValue({
      corridorId: "purple-indiranagar-whitefield",
      horizonMinutes: 15,
      dataMode: "SIMULATED",
      realOperationalEnabled: false,
      windowStartUtc: "2026-12-08T03:30:00.000Z",
      asOfUtc: "2026-12-08T03:30:00.000Z",
      forecastStatus: "ok",
      forecastUnavailableReason: null,
      stations: [],
    });
    vi.spyOn(positioningService, "fetchDriverPositioningHistory").mockResolvedValue({
      recommendations: [],
      commitments: [],
    });
    vi.spyOn(positioningService, "fetchDriverPositioningStatus").mockResolvedValue({
      gate: {
        realOperationalEnabled: false,
        effectiveMode: "SIMULATED",
        envFlagEnabled: false,
        policyFlagEnabled: false,
        mlMode: "SIMULATED",
        realObservationsCount: 0,
        fieldVerifiedActiveZonesCount: 0,
        serviceRateValidatedForReal: false,
        blockingReasons: ["No field-verified zones"],
      },
      policy: {
        versionTag: "pos-policy-v1.0",
        heartbeatTtlSeconds: 90,
        locationTtlSeconds: 120,
        recommendationTtlSeconds: 300,
        commitmentTtlSeconds: 900,
        cooldownSeconds: 480,
        maxDeadheadMeters: 4500,
      },
      eligibility: {
        eligible: true,
        blockingReasons: [],
        advisories: ["Permit pending"],
        checklist: [
          {
            key: "driver_verified",
            label: "Administrator-approved driver profile",
            passed: true,
            blockingInSimulated: true,
            blockingInReal: true,
            detail: "approved",
          },
        ],
        driverProfileId: "dp-1",
        activeVehicle: {
          id: "v-1",
          registrationNumberMasked: "KA03****0001",
          vehicleCategory: "auto_rickshaw",
          seatingCapacity: 3,
          verificationStatus: "approved",
          operationalStatus: "active",
          commercialPermitDeclared: false,
        },
      },
      availability: {
        id: "av-1",
        status: "available",
        dataMode: "SIMULATED",
        activeVehicleId: "v-1",
        declaredAvailableSeats: 3,
        preferredStationCodes: [],
        preferredZoneCodes: [],
        maxDeadheadMeters: 4500,
        locationConsentGranted: true,
        onlineSinceUtc: "2026-12-08T03:25:00.000Z",
        lastHeartbeatUtc: "2026-12-08T03:30:00.000Z",
        expiresAtUtc: "2099-12-08T03:31:30.000Z",
        offlineReason: null,
        version: 2,
      },
      locationStatus: {
        hasFreshLocation: true,
        source: "manual_fallback",
        manualStationCode: "IDN",
        accuracyMeters: 250,
        isUncertain: false,
        qualityReason: null,
        capturedAtUtc: "2026-12-08T03:30:00.000Z",
        expiresAtUtc: "2099-12-08T03:32:00.000Z",
      },
      activeCommitment: null,
      cooldownUntilUtc: null,
      latestRecommendation: {
        _id: "rec-1",
        dataMode: "SIMULATED",
        originUtc: "2026-12-08T03:30:00.000Z",
        horizonMinutes: 15,
        policyVersion: "pos-policy-v1.0",
        status: "offered",
        stayPutRecommended: false,
        stayPutReason: null,
        candidates: [
          {
            rank: 1,
            stationCode: "IDN",
            stationName: "Indiranagar",
            zoneCode: "IDN-PZ1",
            zoneName: "Indiranagar Entrance A Auto Bay",
            zoneReviewStatus: "candidate",
            zoneOperationalStatus: "candidate",
            zoneCapacity: null,
            effectiveCapacity: 6,
            isSimulatedZoneFallback: true,
            score: 0.72,
            scoreBreakdown: {
              demandGapComponent: 0.35,
              zoneQualityComponent: 0.08,
              headroomComponent: 0.2,
              travelPenaltyComponent: 0.01,
            },
            reasonCodes: ["SIMULATED_MODE", "POSITIVE_DEMAND_GAP"],
            straightLineDistanceMeters: 50,
            distanceType: "straight_line_geodesic",
            estimatedTravelSpeedNote: "Straight-line geodesic estimate only (no live road routing)",
            demandRequests: 12.5,
            demandCategory: "high",
            estimatedServiceCapacity: 2.5,
            demandGapRequests: 10,
            presentVehicles: 1,
            incomingCommittedVehicles: 0,
            zoneHeadroomRemaining: 6,
          },
        ],
        waitEstimate: {
          available: false,
          minMinutes: null,
          maxMinutes: null,
          method: null,
          reason: "Observed pickup turnaround wait calibration unavailable prior to Phase 8.",
        },
        expiresAtUtc: "2099-12-08T03:35:00.000Z",
      },
    });
    vi.spyOn(poolingService, "fetchDriverPoolingContext").mockResolvedValue({
      driverUserId: "d-1",
      dataMode: "SIMULATED",
      realOperationalEnabled: false,
      farePolicySummary: {
        versionTag: "sim-fare-v1",
        isFictionalSimulationTariff: true,
        attributionMethod: "segment_seat_proportional",
      },
      zonePlanningAggregates: [],
      privacyNotice: "Aggregate zone counts only; passenger identities hidden.",
      earningsDisabledNotice: "Actual driver payouts belong to Phase 8.",
    });
    vi.spyOn(ridesService, "fetchDriverRideOffers").mockResolvedValue({ offers: [] });
    vi.spyOn(ridesService, "fetchDriverActiveRide").mockResolvedValue({ ride: null });
    vi.spyOn(commutesService, "fetchDriverCommuteDemand").mockResolvedValue({
      dataMode: "SIMULATED",
      isSimulated: true,
      provenance: "SCHEDULED_INTENT_SIGNAL",
      targetDemandUnit: "distinct_commute_occurrences",
      generatedAtUtc: "2026-12-09T09:00:00.000Z",
      horizonHours: 24,
      totalUpcomingOccurrences: 2,
      buckets: [],
      disclaimer: "SIMULATED outlook only",
    });

    wrap(<DriverPositioningPage />);
    await waitFor(() => {
      expect(screen.getByText(/Intelligent Driver Positioning/i)).toBeInTheDocument();
      expect(screen.getByText(/Simulation Positioning Active/i)).toBeInTheDocument();
      expect(screen.getByText(/Indiranagar Entrance A Auto Bay/i)).toBeInTheDocument();
      expect(screen.getByText(/Accept Zone/i)).toBeInTheDocument();
    });
  });

  it("renders AdminPositioningPage with fail-closed lock state and disables Save Policy until audit reason provided", async () => {
    vi.spyOn(authService, "refreshSession").mockRejectedValueOnce(new Error("no"));
    vi.spyOn(positioningService, "fetchAdminPositioningDiagnostics").mockResolvedValue({
      gate: {
        realOperationalEnabled: false,
        effectiveMode: "SIMULATED",
        envFlagEnabled: false,
        policyFlagEnabled: false,
        mlMode: "SIMULATED",
        realObservationsCount: 0,
        fieldVerifiedActiveZonesCount: 0,
        serviceRateValidatedForReal: false,
        blockingReasons: ["No active REAL corridor StationDemandObservations exist."],
      },
      policy: {
        _id: "pol-1",
        versionTag: "pos-policy-v1.0",
        status: "active",
        allowRealOperationalPositioning: false,
        weights: { demandGap: 0.45, zoneQuality: 0.2, capacityHeadroom: 0.2, travelPenalty: 0.15, stayPutBias: 0.08 },
        heartbeatTtlSeconds: 90,
        locationTtlSeconds: 120,
        recommendationTtlSeconds: 300,
        commitmentTtlSeconds: 900,
        cooldownSeconds: 480,
        maxDeadheadMeters: 4500,
        stationCaptureRadiusMeters: 1500,
        assumedRequestsServedPerVehicle15m: 2.5,
        validatedForRealOperations: false,
        simulatedZoneDefaultCapacity: 6,
        maxZoneShareRatio: 0.5,
        updatedAt: "2026-12-08T00:00:00.000Z",
      },
      counts: {
        corridorStations: 16,
        approvedDriversCount: 1,
        approvedActiveVehiclesCount: 1,
        freshLocationCounts: 0,
        activeCommitmentsCount: 0,
        realObsCount: 0,
        simObsCount: 0,
      },
      zoneStats: [
        { _id: { reviewStatus: "candidate", operationalStatus: "candidate", hasCapacity: false }, count: 16 },
      ],
      activeAvailCounts: [],
      recentSnapshotsCount: 0,
    });
    vi.spyOn(positioningService, "fetchAdminPositioningPolicies").mockResolvedValue({
      activePolicy: {
        _id: "pol-1",
        versionTag: "pos-policy-v1.0",
        status: "active",
        allowRealOperationalPositioning: false,
        weights: { demandGap: 0.45, zoneQuality: 0.2, capacityHeadroom: 0.2, travelPenalty: 0.15, stayPutBias: 0.08 },
        heartbeatTtlSeconds: 90,
        locationTtlSeconds: 120,
        recommendationTtlSeconds: 300,
        commitmentTtlSeconds: 900,
        cooldownSeconds: 480,
        maxDeadheadMeters: 4500,
        stationCaptureRadiusMeters: 1500,
        assumedRequestsServedPerVehicle15m: 2.5,
        validatedForRealOperations: false,
        simulatedZoneDefaultCapacity: 6,
        maxZoneShareRatio: 0.5,
        updatedAt: "2026-12-08T00:00:00.000Z",
      },
      policies: [],
    });
    vi.spyOn(positioningService, "fetchCorridorSupply").mockResolvedValue({
      corridorId: "purple-indiranagar-whitefield",
      horizonMinutes: 15,
      dataMode: "SIMULATED",
      realOperationalEnabled: false,
      windowStartUtc: "2026-12-08T03:30:00.000Z",
      asOfUtc: "2026-12-08T03:30:00.000Z",
      forecastStatus: "ok",
      forecastUnavailableReason: null,
      stations: [],
    });

    wrap(<AdminPositioningPage />);
    await waitFor(() => {
      expect(screen.getByText(/Real Operational Positioning LOCKED/i)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Save Policy Version/i })).toBeDisabled();
    });
  });

  it("renders PassengerPoolingPage with explicit non-booking disclosure and solo vs shared quote comparison", async () => {
    vi.spyOn(authService, "refreshSession").mockRejectedValueOnce(new Error("no"));
    const simGate = {
      realOperationalEnabled: false,
      effectiveMode: "SIMULATED" as const,
      envFlagEnabled: false,
      policyFlagEnabled: false,
      regulatoryApprovalVerified: false,
      routingAuthorizedForReal: false,
      phase6RealPositioningEnabled: false,
      realFarePolicyConfigured: false,
      blockingReasons: ["Regulatory review unverified."],
    };
    vi.spyOn(poolingService, "fetchActivePoolingPolicy").mockResolvedValue({
      gate: simGate,
      poolingPolicy: {
        versionTag: "pool-policy-v1.0",
        maxGroupParties: 3,
        maxVehiclePassengerSeats: 3,
        intentTtlSeconds: 1800,
        proposalTtlSeconds: 300,
        defaultMaxDetourMinutes: 10,
        defaultMaxDetourMeters: 2500,
        minCompatibilityScore: 0.45,
      },
      farePolicy: {
        versionTag: "sim-fare-v1.0",
        currency: "INR",
        provenance: "SIMULATED",
        isFictionalSimulationTariff: true,
        baseFarePaise: 3000,
        baseDistanceMeters: 1500,
        perKmRatePaise: 1200,
        perMinuteDurationPaise: 0,
        attributionMethod: "segment_seat_proportional",
        assumptions: ["Fictional dev simulation tariff only."],
      },
    });
    vi.spyOn(metroService, "fetchMetroStations").mockResolvedValue({
      stations: [
        {
          id: "st-idn",
          stationCode: "IDN",
          canonicalName: "Indiranagar",
          corridorOrder: 1,
          line: "purple",
          corridorId: "purple-indiranagar-whitefield",
          isCorridorEndpoint: true,
          isLineTerminus: false,
          location: { type: "Point", coordinates: [77.6386, 12.9783] },
          coordinatePrecision: "rooftop",
          operationalStatus: "operational",
          entrances: [],
          eastboundOffsetSecondsFromIdn: 0,
          westboundOffsetSecondsFromWhtm: 2040,
          sourceRef: "gtfs-odbl",
          datasetVersion: "20261205",
          reviewState: "reviewed",
          version: 1,
          lastVerifiedAtUtc: "2026-12-08T00:00:00.000Z",
          aliases: ["Indiranagar"],
        },
      ],
      total: 1,
      page: 1,
      limit: 50,
    } as any);
    vi.spyOn(metroService, "fetchStationPickupZones").mockResolvedValue({
      stationCode: "IDN",
      canonicalName: "Indiranagar",
      includeCandidates: true,
      disclaimer: "Candidate zone",
      pickupZones: [
        {
          id: "pz-1",
          zoneCode: "IDN-PZ1",
          stationId: "st-idn",
          stationCode: "IDN",
          name: "Indiranagar Entrance A Auto Bay",
          location: { type: "Point", coordinates: [77.6387, 12.9784] },
          suggestedPickupType: "auto_bay",
          vehicleSuitability: ["auto_rickshaw"],
          reviewStatus: "candidate",
          operationalStatus: "candidate",
          capacity: null,
        } as any,
      ],
    });
    vi.spyOn(poolingService, "fetchMyPoolingIntents").mockResolvedValue({
      gate: simGate,
      intents: [],
    });
    vi.spyOn(poolingService, "fetchMyPoolingProposals").mockResolvedValue({
      proposals: [
        {
          id: "prop-1",
          proposalCode: "POOL-TEST-01",
          dataMode: "SIMULATED",
          corridorId: "purple-indiranagar-whitefield",
          pickupStationCode: "IDN",
          pickupZoneCode: "IDN-PZ1",
          pickupZoneReviewStatus: "candidate",
          pickupZoneOperationalStatus: "candidate",
          isSimulatedZoneFallback: true,
          quoteVersion: 1,
          state: "pending_consent",
          active: true,
          requiredSeats: 2,
          vehicleCategory: "auto_rickshaw",
          assumedVehicleCapacity: 3,
          compatibilityScore: 0.84,
          scoreBreakdown: {
            routeOverlapComponent: 0.3,
            detourEfficiencyComponent: 0.25,
            timeAlignmentComponent: 0.14,
            directionAlignmentComponent: 0.1,
            seatUtilizationComponent: 0.05,
          },
          reasonCodes: ["SAME_PICKUP_ZONE", "WITHIN_DETOUR_BOUNDS"],
          routeSummary: {
            routingProviderId: "synthetic-corridor-circuity-v1",
            routingProvenance: "SIMULATED",
            routingDisclaimer: "Synthetic 1.32x circuity simulation only.",
            totalDistanceMeters: 5200,
            totalDurationMinutes: 18,
            segmentOccupancyMaxSeats: 2,
            stops: [
              { stopIndex: 0, action: "pickup", displayLabel: "IDN · IDN-PZ1", distanceFromPrevMeters: 0, onboardSeatsAfter: 2 },
              { stopIndex: 1, action: "drop_off", displayLabel: "Hoodi Circle", distanceFromPrevMeters: 4200, onboardSeatsAfter: 1 },
              { stopIndex: 2, action: "drop_off", displayLabel: "ITPL Main Road", distanceFromPrevMeters: 1000, onboardSeatsAfter: 0 },
            ],
          },
          fareSummary: {
            currency: "INR",
            totalGroupPaise: 7800,
            sumParticipantPaise: 7800,
            farePolicyVersionTag: "sim-fare-v1.0",
            attributionMethod: "segment_seat_proportional",
            provenance: "SIMULATED",
            quoteHash: "hash-1",
            isFictionalSimulationTariff: true,
          },
          poolingPolicyVersionTag: "pool-policy-v1.0",
          consentDeadlineUtc: "2099-12-08T04:00:00.000Z",
          committedAtUtc: null,
          closedReason: null,
          participantCount: 2,
          acceptedCount: 0,
          selfQuote: {
            intentId: "int-1",
            partySize: 1,
            coarseDestinationLabel: "ITPL Main Road",
            soloDistanceMeters: 5000,
            soloDurationMinutes: 17,
            inVehicleDistanceMeters: 5200,
            inVehicleDurationMinutes: 18,
            additionalDistanceMeters: 200,
            additionalDurationMinutes: 1,
            pickupDelayMinutes: 0,
            soloEstimatedPaise: 7200,
            sharedEstimatedPaise: 4100,
            perSeatPaise: 4100,
            estimatedSavingsPaise: 3100,
            savingsAvailable: true,
            consentStatus: "pending",
            respondedAtUtc: null,
          },
          coParticipantsSummary: [
            { coRiderLabel: "Co-rider A", partySize: 1, coarseDestinationLabel: "Hoodi Circle", consentStatus: "pending" },
          ],
          disclaimer: "Simulated planning quote only; not an active driver dispatch.",
        },
      ],
    });

    wrap(<PassengerPoolingPage />);
    const bookAuto = screen.getByRole("button", { name: /^Book Auto$/i });
    expect(bookAuto).toBeDisabled();
    expect(screen.queryByLabelText(/Destination/i)).not.toBeInTheDocument();
    await screen.findByRole("option", { name: "Indiranagar" });
    fireEvent.change(screen.getByLabelText(/Pickup metro station/i), { target: { value: "IDN" } });
    await waitFor(()=>expect(bookAuto).toBeEnabled());
    fireEvent.click(screen.getByRole("button",{name:/Pink 6/i}));
    fireEvent.change(screen.getByLabelText(/Pickup metro station/i),{target:{value:"Hulimavu"}});
    expect(screen.queryByRole("button",{name:/^Book Auto$/i})).toBeNull();
    fireEvent.click(screen.getByRole("button",{name:/Preview pickup/i}));
    expect(screen.getByRole("heading",{name:"Hulimavu"})).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: /Shared Pooling/i }));
    await waitFor(() => {
      expect(screen.getByText(/Simulated Planning Only — No Live Driver Dispatch or Payment/i)).toBeInTheDocument();
      expect(screen.getByText(/POOL-TEST-01/i)).toBeInTheDocument();
      expect(screen.getByText(/₹72\.00/)).toBeInTheDocument();
      expect(screen.getByText(/₹41\.00/)).toBeInTheDocument();
      expect(screen.getByText(/₹31\.00 saved/i)).toBeInTheDocument();
    });
  });

  it("renders AdminPoolingPage with fail-closed REAL gate lock and disabled policy publish until reason entered", async () => {
    vi.spyOn(authService, "refreshSession").mockRejectedValueOnce(new Error("no"));
    vi.spyOn(poolingService, "fetchAdminPoolingDiagnostics").mockResolvedValue({
      gate: {
        realOperationalEnabled: false,
        effectiveMode: "SIMULATED",
        envFlagEnabled: false,
        policyFlagEnabled: false,
        regulatoryApprovalVerified: false,
        routingAuthorizedForReal: false,
        phase6RealPositioningEnabled: false,
        realFarePolicyConfigured: false,
        blockingReasons: ["POOLING_ALLOW_REAL_OPERATIONAL=false (fail-closed default)"],
      },
      reconciled: { expiredProposals: 0, expiredIntents: 0, releasedHolds: 0 },
      activePoolingPolicy: {
        versionTag: "pool-policy-v1.0",
        allowRealOperationalPooling: false,
        regulatoryApprovalVerified: false,
        minCompatibilityScore: 0.45,
        maxGroupParties: 3,
        maxVehiclePassengerSeats: 3,
        simulatedPoolSeatsPerZoneWindow: 12,
        updatedAt: "2026-12-08T00:00:00.000Z",
      },
      activeSimFarePolicy: {
        versionTag: "sim-fare-v1.0",
        baseFarePaise: 3000,
        baseDistanceMeters: 1500,
        perKmRatePaise: 1200,
        attributionMethod: "segment_seat_proportional",
        isFictionalSimulationTariff: true,
        updatedAt: "2026-12-08T00:00:00.000Z",
      },
      intentCounts: [],
      proposalCounts: [],
      activeHoldsCount: 0,
      poolCounters: [],
      recentAudits: [],
    });

    wrap(<AdminPoolingPage />);
    await waitFor(() => {
      expect(screen.getByText(/REAL Operational Pooling LOCKED \(Fail-Closed\)/i)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Publish Pooling Policy/i })).toBeDisabled();
    });
  });

  it("renders AdminRidesPage with fail-closed REAL lock and disables Save Ride Policy Version until audit reason entered", async () => {
    vi.spyOn(authService, "refreshSession").mockRejectedValueOnce(new Error("no"));
    vi.spyOn(ridesService, "fetchAdminRidesDiagnostics").mockResolvedValue({
      gate: {
        realOperationalEnabled: false,
        effectiveMode: "SIMULATED",
        envFlagEnabled: false,
        policyFlagEnabled: false,
        commercialDispatchAuthorized: false,
        securityBlockersCleared: false,
        phase6RealEnabled: false,
        phase7RealEnabled: false,
        blockingReasons: ["Environment lock RIDES_ALLOW_REAL_OPERATIONAL is false."],
      },
      policy: {
        versionTag: "ride-policy-sim-v1.0",
        allowRealOperationalRides: false,
        commercialDispatchAuthorized: false,
        securityBlockersCleared: false,
        requestTtlSeconds: 600,
        offerTtlSeconds: 45,
        pickupCodeTtlSeconds: 900,
        maxOfferRounds: 4,
        updatedAt: "2026-12-09T00:00:00.000Z",
      },
      reconciled: { expiredOffers: 0, expiredRequests: 0, closedChatThreads: 0 },
      requestCounts: [],
      rideCounts: [],
      activeOffers: [],
      activeRequests: [],
      recentRides: [],
      recentAudits: [],
    });

    wrap(<AdminRidesPage />);
    await waitFor(() => {
      expect(screen.getByText(/REAL Ride Dispatch LOCKED \(Fail-Closed\)/i)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Save Ride Policy Version/i })).toBeDisabled();
    });
  });

  it("renders PassengerNotificationsPage with owner-scoped SIMULATED badges and unread status", async () => {
    vi.spyOn(authService, "refreshSession").mockRejectedValueOnce(new Error("no"));
    vi.spyOn(ridesService, "fetchMyNotifications").mockResolvedValue({
      unreadCount: 1,
      notifications: [
        {
          id: "n-1",
          category: "ride",
          dataMode: "SIMULATED",
          isSimulated: true,
          title: "Driver Arrived at IDN-PZ1",
          body: "Request your one-time boarding code inside Rides.",
          deepLink: "/passenger/rides",
          rideId: "r-1",
          readAtUtc: null,
          createdAt: "2026-12-09T09:00:00.000Z",
        },
      ],
    });

    wrap(<PassengerNotificationsPage />);
    await waitFor(() => {
      expect(screen.getByText(/Driver Arrived at IDN-PZ1/i)).toBeInTheDocument();
      expect(screen.getByText(/1 unread/i)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Mark All Read/i })).toBeInTheDocument();
    });
  });

  it("renders PassengerCommutesPage with SIMULATED non-booking banner and AdminCommutesPage with locked REAL gate", async () => {
    vi.spyOn(authService, "refreshSession").mockRejectedValue(new Error("no"));
    vi.spyOn(commutesService, "fetchCommuteStatus").mockResolvedValue({
      dataMode: "SIMULATED",
      realOperationalEnabled: false,
      blockingReasons: ["COMMUTES_ALLOW_REAL_OPERATIONAL environment flag is false."],
      policyVersion: "commute-policy-sim-v1.0",
      reverseDirectionMode: "planning_only",
      defaultHorizonDays: 14,
      maxTemplateValidityDays: 90,
      matchingLeadMinutes: 45,
      dispatchLeadMinutes: 20,
      serverTimestampUtc: "2026-12-09T09:00:00.000Z",
    });
    vi.spyOn(metroService, "fetchMetroStations").mockResolvedValue({
      stations: [
        {
          id: "s-k1",
          stationCode: "KRAM",
          canonicalName: "Krishnarajapura",
          kannadaName: null,
          aliases: ["KR Puram"],
          line: "purple",
          corridorId: "purple-indiranagar-whitefield",
          corridorOrder: 5,
          isCorridorEndpoint: false,
          isLineTerminus: false,
          location: { type: "Point", coordinates: [77.6776, 12.9999] },
          coordinatePrecision: "gtfs",
          operationalStatus: "operational",
          entrances: [],
          eastboundOffsetSecondsFromIdn: 600,
          westboundOffsetSecondsFromWhtm: 1350,
          sourceRef: "gtfs",
          datasetVersion: "20261209",
          reviewState: "reviewed",
          version: 1,
          lastVerifiedAtUtc: "2026-12-09T00:00:00.000Z",
          pickupZoneSummary: { totalEligibleZones: 1, fieldVerifiedZones: 0 },
        },
      ],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
      provenance: {
        dataMode: "SCHEDULED",
        sourceType: "community_derived_odbl",
        authority: "BMRCL",
        providerId: "vonter-bmrcl-gtfs-odbl",
        datasetVersion: "20261209",
        sourceReference: "gtfs",
        observationTimestampUtc: null,
        ingestionTimestampUtc: "2026-12-09T00:00:00.000Z",
        effectiveServicePeriod: "20261209-20271209",
        freshnessStatus: "fresh",
        expiresAtUtc: null,
        qualityFlags: [],
        availabilityStatus: "available",
      },
    });
    vi.spyOn(metroService, "fetchStationPickupZones").mockResolvedValue({
      stationCode: "KRAM",
      canonicalName: "Krishnarajapura",
      includeCandidates: true,
      pickupZones: [
        {
          id: "pz-k1",
          zoneCode: "PZ-KRM-01",
          stationId: "s-k1",
          stationCode: "KRAM",
          name: "KR Pura Station Bay",
          entranceReference: "Bay 1",
          location: { type: "Point", coordinates: [77.6779, 13.0001] },
          suggestedPickupType: "auto_bay",
          vehicleSuitability: ["auto_rickshaw"],
          capacity: null,
          reviewStatus: "candidate",
          operationalStatus: "candidate",
          provenance: "osm",
          sourceRef: "osm",
          datasetVersion: "20261209",
        },
      ],
      disclaimer: "candidate",
    });
    vi.spyOn(commutesService, "fetchMyCommutes").mockResolvedValue({ commutes: [] });
    vi.spyOn(commutesService, "fetchUpcomingOccurrences").mockResolvedValue({ occurrences: [] });

    wrap(<PassengerCommutesPage />);
    await waitFor(() => {
      const reminder = screen.getByText(/Planning Preference Only — Never an Automatic Booking/i);
      expect(reminder).toBeInTheDocument();
      expect(reminder.closest("[role]")).toHaveAttribute("role", "status");
      expect(screen.getByRole("button", { name: /Save Recurring Schedule/i })).toBeInTheDocument();
    });

    vi.spyOn(commutesService, "fetchAdminCommuteDiagnostics").mockResolvedValue({
      policy: {
        versionTag: "commute-policy-sim-v1.0",
        dataMode: "SIMULATED",
        allowRealOperationalCommutes: false,
        defaultHorizonDays: 14,
        maxTemplateValidityDays: 90,
        matchingLeadMinutes: 45,
        dispatchLeadMinutes: 20,
        occurrenceReviewTtlMinutes: 30,
        reminderLeadMinutes: 60,
        maxWorkerRetries: 3,
        workerBatchSize: 25,
        reverseDirectionMode: "planning_only",
      },
      gate: {
        effectiveMode: "SIMULATED",
        realOperationalEnabled: false,
        blockingReasons: ["COMMUTES_ALLOW_REAL_OPERATIONAL environment flag is false."],
      },
      schedulerHealth: {
        workerIntervalSeconds: 45,
        workerActiveInCurrentEnv: false,
        lease: null,
      },
      templateBreakdown: [],
      occurrenceBreakdown: [],
      recentErrors: [],
      upcomingSignalSummary: { totalUpcomingOccurrences: 0, bucketCount: 0 },
    });

    wrap(<AdminCommutesPage />);
    await waitFor(() => {
      expect(screen.getByText(/REAL Operational Commutes Gate \(SIMULATED\)/i)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Publish Policy Version/i })).toBeDisabled();
    });
  });

  it("renders CorridorDisruptionBanner with honest unknown/simulated separation and AdminDisruptionsPage with fail-closed gate", async () => {
    vi.spyOn(authService, "refreshSession").mockResolvedValue({
      accessToken: "tok-a10",
      csrfToken: "csrf-1",
      user: {
        id: "a-10",
        fullName: "Admin Ten",
        email: "admin10@metropulse.local",
        role: "admin",
        status: "active",
        emailVerified: true,
        phone: null,
        phoneVerified: false,
        profileImageRef: null,
        preferredLanguage: "en",
        lastLoginAtUtc: null,
        createdAt: "2026-12-09T09:00:00.000Z",
        updatedAt: "2026-12-09T09:00:00.000Z",
      },
    });
    vi.spyOn(disruptionsService, "fetchCorridorDisruptionOverview").mockResolvedValue({
      corridorId: "purple-indiranagar-whitefield",
      asOfUtc: "2026-12-09T10:00:00.000Z",
      policyVersion: "disruption-policy-sim-v1.0",
      realFeedStatus: {
        corridorKnowledgeStatus: "unknown",
        liveFeedAuthorizedAndHealthy: false,
        explanation: "Real BMRCL alert feed is unavailable; status is unknown.",
        expiredUnconfirmedCount: 0,
      },
      informationalRealNotices: [],
      simulatedActiveDisruptions: [
        {
          disruptionCode: "DSP-SIM1",
          dataMode: "SIMULATED",
          isSimulated: true,
          provenance: "SIMULATED",
          verificationStatus: "simulated_fixture",
          incidentType: "station_closed",
          estimatedImpactLevel: "critical",
          affectedStationCodes: ["WHTM"],
          restrictedPickupZoneCodes: ["WHTM-PZ1"],
          title: "Simulated WHTM Closed",
          summaryPlainText: "WHTM terminal temporarily closed in simulation.",
          publisher: "MetroPulse Simulator",
          publishedAtUtc: "2026-12-09T09:50:00.000Z",
          effectiveStartUtc: "2026-12-09T09:50:00.000Z",
        },
      ],
      sources: [],
    });

    wrap(<CorridorDisruptionBanner stationCode="WHTM" />);
    await waitFor(() => {
      expect(screen.getByText(/Real BMRCL Alert Status: UNKNOWN/i)).toBeInTheDocument();
      expect(screen.getByText(/Simulated WHTM Closed \(DSP-SIM1\)/i)).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: /Find SIMULATED Alternatives near WHTM/i })
      ).toBeInTheDocument();
    });

    vi.spyOn(disruptionsService, "fetchAdminDisruptionDiagnostics").mockResolvedValue({
      asOfUtc: "2026-12-09T10:00:00.000Z",
      gate: {
        allowed: false,
        effectiveMode: "SIMULATED",
        blockers: ["DISRUPTIONS_ALLOW_REAL_OPERATIONAL=false keeps real alternatives locked."],
        flagEnabled: false,
        policyAllowReal: false,
        policyVersion: "disruption-policy-sim-v1.0",
      },
      activePolicy: {
        versionTag: "disruption-policy-sim-v1.0",
        allowRealOperational: false,
        maxAlternativesPerQuery: 8,
        staleNoticeMinutes: 60,
      },
      sources: [
        {
          sourceKey: "bmrcl_authorized_feed",
          adapterType: "authorized_feed",
          publisher: "BMRCL / IUDX",
          authorityLevel: "official_partner",
          defaultDataMode: "REAL",
          enabled: true,
          pollingEnabled: false,
          lastPollOutcome: "disabled",
          lastPollMessage: "Disabled by default.",
          limitations: [],
        },
      ],
      lifecycleBreakdown: { published: 1 },
      conflictCount: 0,
      disruptions: [],
      recentDeliveries: [],
    });

    wrap(<AdminDisruptionsPage />);
    await waitFor(() => {
      expect(
        screen.getByText(/Real Operational Disruption Gate: FAIL-CLOSED LOCKED/i)
      ).toBeInTheDocument();
      expect(screen.getByText("bmrcl_authorized_feed")).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: /Simulate WHTM Terminal Closed/i })
      ).toBeInTheDocument();
    });
  });

  it("renders DriverAnalyticsPage, OperatorAnalyticsPage (k-anonymity), and AdminAnalyticsPage with estimate-only & unavailable guards", async () => {
    document.cookie = "mp_session_hint=1; path=/";
    vi.spyOn(authService, "refreshSession").mockResolvedValue({
      accessToken: "tok-a11",
      csrfToken: "csrf-1",
      user: {
        id: "drv-11",
        fullName: "Analytics Tester",
        email: "analytics11@metropulse.local",
        role: "driver",
        status: "active",
        emailVerified: true,
        phone: null,
        phoneVerified: false,
        profileImageRef: null,
        preferredLanguage: "en",
        lastLoginAtUtc: null,
        createdAt: "2026-12-09T09:00:00.000Z",
        updatedAt: "2026-12-09T09:00:00.000Z",
      },
    });

    vi.spyOn(analyticsService, "fetchDriverAnalyticsSummary").mockResolvedValue({
      scope: "driver",
      driverVerificationStatus: "approved",
      definitionVersion: "analytics-metrics/v1.0.0",
      dataMode: "SIMULATED",
      provenance: "SIMULATED",
      window: {
        windowStartUtc: "2026-12-02T18:30:00.000Z",
        windowEndUtc: "2026-12-09T18:30:00.000Z",
        granularity: "day",
        days: 7,
        startDateIst: "2026-12-03",
        endDateIst: "2026-12-09",
        timezone: "Asia/Kolkata",
      },
      computedAtUtc: "2026-12-09T12:00:00.000Z",
      disclaimer: "SIMULATED DEVELOPMENT ANALYTICS — Estimate only.",
      waitEstimateAvailable: false,
      emptyStateMessage: null,
      activity: {
        coveredOnlineSeconds: 3600,
        occupiedSeconds: 1200,
        repositioningSeconds: 900,
        idleSeconds: 1500,
        idleEpisodesCount: 2,
        avgIdleEpisodeSeconds: 750,
        utilizationRate: 0.3333,
        idleShare: 0.4167,
        availabilityCoverage: "covered",
      },
      fareActivity: {
        title: "Estimated fare activity (Estimate-only — no payouts)",
        currency: "INR",
        realMoneySettledStatus: "unavailable",
        completedRideEstimatedFareTotalPaise: 10001,
        completedRidesCount: 1,
        completedRidesWithValidFareCount: 1,
        completedRideEstimatedFareAvgPaise: 10001,
        estimatedFarePerCoveredOnlineHourPaise: 10001,
        quotedCancelledOrInterruptedPaise: 0,
        quotedPendingActivePaise: 0,
        policyVersionTags: ["fare-v1"],
        excludedMissingFareCount: 0,
      },
      reliability: {
        uniqueRideRequestsCount: 1,
        completedRidesCount: 1,
        cancelledRidesCount: 0,
        interruptedRidesCount: 0,
        completedParticipantJourneysCount: 3,
        rideCompletionRate: 1,
        rideCancellationRate: 0,
        pickupWaitMedianSeconds: 240,
        pickupWaitP90Seconds: null,
        pickupWaitSampleCount: 3,
        driverOffersTotal: 1,
        driverOffersAccepted: 1,
        completedPooledRidesCount: 1,
        pooledRideShare: 1,
      },
      positioningSummary: {
        recommendationsIssued: 1,
        recommendationsAccepted: 1,
        acceptanceRate: 1,
        arrivalsRecorded: 1,
        distanceLabel: "Synthetic only",
      },
      kpis: [],
      comparison: null,
      qualityWarnings: [],
    });
    vi.spyOn(analyticsService, "fetchDriverAnalyticsTrends").mockResolvedValue({
      definitionVersion: "analytics-metrics/v1.0.0",
      dataMode: "SIMULATED",
      window: {
        windowStartUtc: "2026-12-02T18:30:00.000Z",
        windowEndUtc: "2026-12-09T18:30:00.000Z",
        granularity: "day",
        days: 7,
        startDateIst: "2026-12-03",
        endDateIst: "2026-12-09",
        timezone: "Asia/Kolkata",
      },
      points: [
        {
          dateIst: "2026-12-09",
          coveredOnlineSeconds: 3600,
          occupiedSeconds: 1200,
          idleSeconds: 1500,
          utilizationRate: 0.3333,
          completedRidesCount: 1,
          estimatedFareTotalPaise: 10001,
        },
      ],
    });
    vi.spyOn(analyticsService, "fetchDriverAnalyticsRides").mockResolvedValue({ items: [] });

    wrap(<DriverAnalyticsPage />);
    await waitFor(() => {
      expect(screen.getByText(/Estimated fare activity \(Estimate-only/i)).toBeInTheDocument();
      expect(screen.getByText(/Real Cash \/ Payout: Unavailable/i)).toBeInTheDocument();
      expect(screen.getByText(/33\.3%/i)).toBeInTheDocument();
    });

    vi.spyOn(operatorService, "fetchMyOperators").mockResolvedValue({
      operators: [
        {
          _id: "op-11",
          organizationCode: "ev-feeder",
          organizationName: "Whitefield EV Collective",
          ownerUserId: "op-owner-11",
          operatorCategory: "shuttle_fleet",
          contactEmail: "op@metropulse.local",
          operatingRegions: ["Bengaluru East"],
          verificationStatus: "approved",
          operationalStatus: "active",
          createdAt: "2026-12-09T09:00:00.000Z",
          updatedAt: "2026-12-09T09:00:00.000Z",
        },
      ],
      memberships: [],
    });
    vi.spyOn(analyticsService, "fetchOperatorAnalyticsSummary").mockResolvedValue({
      scope: "operator",
      operatorId: "op-11",
      organizationName: "Whitefield EV Collective",
      definitionVersion: "analytics-metrics/v1.0.0",
      dataMode: "SIMULATED",
      provenance: "SIMULATED",
      window: {
        windowStartUtc: "2026-12-02T18:30:00.000Z",
        windowEndUtc: "2026-12-09T18:30:00.000Z",
        granularity: "day",
        days: 7,
        startDateIst: "2026-12-03",
        endDateIst: "2026-12-09",
        timezone: "Asia/Kolkata",
      },
      computedAtUtc: "2026-12-09T12:00:00.000Z",
      attributionPolicy: "Explicit operatorId only.",
      privacyNotice: "K-anonymity k=5 enforced.",
      fleetSize: 2,
      activeDriversInWindow: 2,
      fleetAggregateSuppressed: true,
      activity: {
        coveredOnlineSeconds: 0,
        occupiedSeconds: 0,
        repositioningSeconds: 0,
        idleSeconds: 0,
        idleEpisodesCount: 0,
        avgIdleEpisodeSeconds: null,
        utilizationRate: null,
        idleShare: null,
        availabilityCoverage: "unavailable",
        suppressionNote: "Per-driver fleet utilization details withheld when active sample < k=5.",
      },
      fareActivity: {
        title: "Estimated fleet fare activity",
        currency: "INR",
        completedRideEstimatedFareTotalPaise: 3800,
        completedRidesCount: 1,
        completedRideEstimatedFareAvgPaise: 3800,
        estimatedFarePerCoveredOnlineHourPaise: null,
      },
      reliability: {
        uniqueRideRequestsCount: 1,
        completedRidesCount: 1,
        cancelledRidesCount: 0,
        interruptedRidesCount: 0,
        completedParticipantJourneysCount: 1,
        rideCompletionRate: 1,
        rideCancellationRate: 0,
        pickupWaitMedianSeconds: 120,
        pickupWaitP90Seconds: null,
        pickupWaitSampleCount: 1,
        driverOffersTotal: 1,
        driverOffersAccepted: 1,
        completedPooledRidesCount: 0,
        pooledRideShare: 0,
      },
      commutes: {
        scheduledDispatchEligibleCount: 0,
        fulfilledCount: 0,
        planningOnlyReverseCount: 0,
        fulfillmentRate: null,
      },
      disruptions: {
        uniqueIncidentsCount: 0,
        affectedJourneysCount: 0,
        liveFeedAvailable: false,
        realFeedNote: "Unavailable",
      },
    });
    vi.spyOn(analyticsService, "fetchOperatorAnalyticsStations").mockResolvedValue({
      definitionVersion: "analytics-metrics/v1.0.0",
      operatorId: "op-11",
      dataMode: "SIMULATED",
      kAnonymityMin: 5,
      stations: [
        {
          stationCode: "IDN",
          distinctDriversCount: null,
          suppressed: true,
          suppressionReason: "Suppressed for privacy (distinct subjects < k=5).",
          metrics: null,
        },
      ],
    });
    vi.spyOn(analyticsService, "fetchOperatorAnalyticsTrends").mockResolvedValue({
      definitionVersion: "analytics-metrics/v1.0.0",
      operatorId: "op-11",
      dataMode: "SIMULATED",
      window: {
        windowStartUtc: "2026-12-02T18:30:00.000Z",
        windowEndUtc: "2026-12-09T18:30:00.000Z",
        granularity: "day",
        days: 7,
        startDateIst: "2026-12-03",
        endDateIst: "2026-12-09",
        timezone: "Asia/Kolkata",
      },
      points: [],
    });

    wrap(<OperatorAnalyticsPage />);
    await waitFor(() => {
      expect(screen.getByText(/Operator Fleet & Corridor Analytics/i)).toBeInTheDocument();
      expect(screen.getByText(/Suppressed \(<k\)/i)).toBeInTheDocument();
      expect(screen.getByText(/Suppressed for privacy \(distinct subjects < k=5\)/i)).toBeInTheDocument();
    });

    vi.spyOn(analyticsService, "fetchAdminAnalyticsOverview").mockResolvedValue({
      scope: "system",
      definitionVersion: "analytics-metrics/v1.0.0",
      dataMode: "SIMULATED",
      provenance: "SIMULATED",
      disclaimer: "SIMULATED CORRIDOR ANALYTICS",
      window: {
        windowStartUtc: "2026-12-02T18:30:00.000Z",
        windowEndUtc: "2026-12-09T18:30:00.000Z",
        granularity: "day",
        days: 7,
        startDateIst: "2026-12-03",
        endDateIst: "2026-12-09",
        timezone: "Asia/Kolkata",
      },
      gate: {
        flagEnabled: false,
        realCommercialEnabled: false,
        realObservationsCount: 0,
        fieldVerifiedZonesCount: 0,
        kAnonymityMin: 5,
        maxQueryDays: 90,
        blockers: ["0 real LIVE/HISTORICAL StationDemandObservations exist."],
      },
      activity: {
        coveredOnlineSeconds: 3600,
        occupiedSeconds: 1200,
        repositioningSeconds: 900,
        idleSeconds: 1500,
        idleEpisodesCount: 2,
        avgIdleEpisodeSeconds: 750,
        utilizationRate: 0.3333,
        idleShare: 0.4167,
        availabilityCoverage: "covered",
      },
      fareActivity: {
        currency: "INR",
        realMoneySettledStatus: "unavailable",
        completedRideEstimatedFareTotalPaise: 10001,
        completedRidesCount: 1,
      },
      reliability: {
        uniqueRideRequestsCount: 1,
        completedRidesCount: 1,
        cancelledRidesCount: 0,
        interruptedRidesCount: 0,
        completedParticipantJourneysCount: 1,
        rideCompletionRate: 1,
        rideCancellationRate: 0,
        pickupWaitMedianSeconds: 200,
        pickupWaitP90Seconds: null,
        pickupWaitSampleCount: 1,
        driverOffersTotal: 1,
        driverOffersAccepted: 1,
        completedPooledRidesCount: 1,
        pooledRideShare: 1,
      },
      forecastEvaluation: {
        matchedEvaluationRows: 0,
        mae: null,
        rmse: null,
        signedBias: null,
        wape: null,
        interval80Coverage: null,
        excludedContaminatedCount: 0,
        status: "unavailable",
        note: "0 matched realized StationDemandObservation windows.",
      },
      positioning: {
        recommendationsIssued: 0,
        commitmentsRecorded: 0,
        overAllocatedZonesCount: 0,
        zoneCapacityNote: "All corridor pickup zones remain candidate with capacity=null.",
      },
      commutes: {
        scheduledDispatchEligibleCount: 0,
        fulfilledCount: 0,
        planningOnlyReverseCount: 0,
        fulfillmentRate: null,
      },
      disruptions: {
        uniqueIncidentsCount: 0,
        affectedJourneysCount: 0,
        liveFeedAvailable: false,
        realFeedNote: "Unavailable",
      },
      reconciliation: {
        latestRun: null,
        openQualityIssuesCount: 0,
      },
    });
    vi.spyOn(analyticsService, "fetchAdminAnalyticsDataQuality").mockResolvedValue({
      definitionVersion: "analytics-metrics/v1.0.0",
      dataMode: "SIMULATED",
      realObservationsCount: 0,
      issues: [],
      recentReconciliationRuns: [],
    });
    vi.spyOn(analyticsService, "fetchAdminPilotReadiness").mockResolvedValue({
      definitionVersion: "analytics-metrics/v1.0.0",
      generatedAtUtc: "2026-12-09T12:00:00.000Z",
      pilotReadyForRealOperations: false,
      evaluatedCorridor: "Indiranagar–Whitefield",
      caveat: "No fictional readiness score.",
      checklist: [
        {
          key: "real_obs",
          label: "Real StationDemandObservations",
          ready: false,
          blocker: "0 real LIVE/HISTORICAL observations collected.",
        },
      ],
    });

    wrap(<AdminAnalyticsPage />);
    await waitFor(() => {
      expect(screen.getByText(/Real Operational Release Gate: FAIL-CLOSED LOCKED/i)).toBeInTheDocument();
      expect(screen.getByText(/Pilot Readiness Evidence-Gap Checklist/i)).toBeInTheDocument();
      expect(screen.getByText(/Forecast Error \(unavailable\)/i)).toBeInTheDocument();
    });
  });
});
