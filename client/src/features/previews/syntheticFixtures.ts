/**
 * Explicit Phase 3 synthetic preview fixtures.
 * NEVER presented as live BMRCL telemetry, observed ridership, or real fare quotes.
 * Actual station validation, GTFS static data, and 2dsphere queries arrive in Phase 4.
 */

export interface StationPreviewFixture {
  stationId: string;
  order: number;
  name: string;
  line: "Purple Line";
  lat: number;
  lng: number;
  pickupZones: string[];
  nearbyHubs: string[];
  syntheticDemandBand: "moderate" | "high" | "surge_preview";
  provenance: "synthetic_preview";
}

export const SYNTHETIC_CORRIDOR_STATIONS: StationPreviewFixture[] = [
  {
    stationId: "indiranagar",
    order: 1,
    name: "Indiranagar",
    line: "Purple Line",
    lat: 12.97826,
    lng: 77.63853,
    pickupZones: ["Gate A — 100ft Road Auto Bay", "Gate B — CMH Road"],
    nearbyHubs: ["100ft Road", "HAL 2nd Stage", "Domlur"],
    syntheticDemandBand: "high",
    provenance: "synthetic_preview",
  },
  {
    stationId: "sv-road",
    order: 2,
    name: "Swami Vivekananda Road",
    line: "Purple Line",
    lat: 12.98596,
    lng: 77.64494,
    pickupZones: ["Old Madras Road Exit"],
    nearbyHubs: ["RMZ Infinity", "CV Raman Nagar"],
    syntheticDemandBand: "moderate",
    provenance: "synthetic_preview",
  },
  {
    stationId: "baiyappanahalli",
    order: 3,
    name: "Baiyappanahalli",
    line: "Purple Line",
    lat: 12.99076,
    lng: 77.65247,
    pickupZones: ["Main Terminal Forecourt", "Bus Feeder Bay"],
    nearbyHubs: ["Bagmane Tech Park", "Old Madras Road"],
    syntheticDemandBand: "high",
    provenance: "synthetic_preview",
  },
  {
    stationId: "benniganahalli",
    order: 4,
    name: "Benniganahalli",
    line: "Purple Line",
    lat: 12.99637,
    lng: 77.66826,
    pickupZones: ["Tin Factory Approach Bay"],
    nearbyHubs: ["Tin Factory", "Outer Ring Road Junction"],
    syntheticDemandBand: "high",
    provenance: "synthetic_preview",
  },
  {
    stationId: "kr-puram",
    order: 5,
    name: "Krishnarajapura (KR Puram)",
    line: "Purple Line",
    lat: 13.0,
    lng: 77.6775,
    pickupZones: ["Railway Skywalk Side", "Whitefield Road Bay"],
    nearbyHubs: ["KR Puram Railway Station", "Mahadevapura"],
    syntheticDemandBand: "surge_preview",
    provenance: "synthetic_preview",
  },
  {
    stationId: "singayyanapalya",
    order: 6,
    name: "Singayyanapalya",
    line: "Purple Line",
    lat: 12.99678,
    lng: 77.69217,
    pickupZones: ["Phoenix Marketcity Gate"],
    nearbyHubs: ["Mahadevapura", "Phoenix Marketcity"],
    syntheticDemandBand: "moderate",
    provenance: "synthetic_preview",
  },
  {
    stationId: "garudacharapalya",
    order: 7,
    name: "Garudacharapalya",
    line: "Purple Line",
    lat: 12.99356,
    lng: 77.70376,
    pickupZones: ["ITPL Main Road West Gate"],
    nearbyHubs: ["Brigade Metropolis", "Decathlon Stretch"],
    syntheticDemandBand: "moderate",
    provenance: "synthetic_preview",
  },
  {
    stationId: "hoodi",
    order: 8,
    name: "Hoodi",
    line: "Purple Line",
    lat: 12.98873,
    lng: 77.71127,
    pickupZones: ["Hoodi Circle North", "Graphite India Side"],
    nearbyHubs: ["Hoodi Circle", "Graphite India"],
    syntheticDemandBand: "high",
    provenance: "synthetic_preview",
  },
  {
    stationId: "seetharamapalya",
    order: 9,
    name: "Seetharamapalya",
    line: "Purple Line",
    lat: 12.98092,
    lng: 77.70887,
    pickupZones: ["EPIP Zone Approach"],
    nearbyHubs: ["EPIP Industrial Area", "Brookefield"],
    syntheticDemandBand: "moderate",
    provenance: "synthetic_preview",
  },
  {
    stationId: "kundalahalli",
    order: 10,
    name: "Kundalahalli",
    line: "Purple Line",
    lat: 12.97746,
    lng: 77.71576,
    pickupZones: ["SAP Labs Exit", "AECS Layout Bay"],
    nearbyHubs: ["SAP Labs", "AECS Layout", "Brookefield"],
    syntheticDemandBand: "high",
    provenance: "synthetic_preview",
  },
  {
    stationId: "nallurhalli",
    order: 11,
    name: "Nallurhalli",
    line: "Purple Line",
    lat: 12.97653,
    lng: 77.72476,
    pickupZones: ["Nallurhalli Main Road"],
    nearbyHubs: ["Vydehi Circle", "KTPO"],
    syntheticDemandBand: "moderate",
    provenance: "synthetic_preview",
  },
  {
    stationId: "sri-sathya-sai-hospital",
    order: 12,
    name: "Sri Sathya Sai Hospital",
    line: "Purple Line",
    lat: 12.98122,
    lng: 77.72754,
    pickupZones: ["Hospital Forecourt Gate"],
    nearbyHubs: ["Sri Sathya Sai Hospital", "EPIP East"],
    syntheticDemandBand: "moderate",
    provenance: "synthetic_preview",
  },
  {
    stationId: "pattandur-agrahara",
    order: 13,
    name: "Pattandur Agrahara",
    line: "Purple Line",
    lat: 12.98761,
    lng: 77.73821,
    pickupZones: ["ITPL Gate B", "Ascendas Park Square"],
    nearbyHubs: ["ITPL", "International Tech Park Bengaluru"],
    syntheticDemandBand: "surge_preview",
    provenance: "synthetic_preview",
  },
  {
    stationId: "kadugodi-tree-park",
    order: 14,
    name: "Kadugodi Tree Park",
    line: "Purple Line",
    lat: 12.98565,
    lng: 77.7469,
    pickupZones: ["Tree Park Gate"],
    nearbyHubs: ["Kadugodi", "Belathur"],
    syntheticDemandBand: "moderate",
    provenance: "synthetic_preview",
  },
  {
    stationId: "hopefarm-channasandra",
    order: 15,
    name: "Hopefarm Channasandra",
    line: "Purple Line",
    lat: 12.98793,
    lng: 77.75409,
    pickupZones: ["Hopefarm Junction Bay"],
    nearbyHubs: ["Hopefarm Junction", "Channasandra", "Varthur Road"],
    syntheticDemandBand: "high",
    provenance: "synthetic_preview",
  },
  {
    stationId: "whitefield-kadugodi",
    order: 16,
    name: "Whitefield (Kadugodi)",
    line: "Purple Line",
    lat: 12.99507,
    lng: 77.75777,
    pickupZones: ["Terminal Auto Stand", "Feeder Shuttle Bay"],
    nearbyHubs: ["Whitefield Railway Station", "Kadugodi Depot"],
    syntheticDemandBand: "surge_preview",
    provenance: "synthetic_preview",
  },
];

export interface ForecastHorizonPreviewFixture {
  horizonLabel: string;
  syntheticRequests: number;
  syntheticAvailableSeats: number;
  confidenceLabel: string;
}

export const SYNTHETIC_FORECAST_PREVIEW: ForecastHorizonPreviewFixture[] = [
  {
    horizonLabel: "+5 min (Preview)",
    syntheticRequests: 14,
    syntheticAvailableSeats: 11,
    confidenceLabel: "Synthetic layout sample",
  },
  {
    horizonLabel: "+15 min (Preview)",
    syntheticRequests: 24,
    syntheticAvailableSeats: 15,
    confidenceLabel: "Synthetic layout sample",
  },
  {
    horizonLabel: "+30 min (Preview)",
    syntheticRequests: 19,
    syntheticAvailableSeats: 18,
    confidenceLabel: "Synthetic layout sample",
  },
];

export interface FutureRideContractPreview {
  contractName: string;
  reservedFields: string[];
  phaseTarget: string;
}

export const FUTURE_MOBILITY_CONTRACTS: FutureRideContractPreview[] = [
  {
    contractName: "RideRequest & FareEstimate",
    reservedFields: ["stationId", "pickupZoneId", "requestedMode", "farePaise", "status"],
    phaseTarget: "Phase 7 / 8",
  },
  {
    contractName: "PoolingMatch & Consent",
    reservedFields: ["compatibilityScore", "maxDetourMinutes", "passengerConsents", "seatingCapacity"],
    phaseTarget: "Phase 7",
  },
  {
    contractName: "PositioningRecommendation",
    reservedFields: ["recommendedStationId", "demandSupplyGap", "confidenceScore", "cooldownUntilUtc"],
    phaseTarget: "Phase 6",
  },
];
