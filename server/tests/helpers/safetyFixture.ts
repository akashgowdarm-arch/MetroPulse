import { hashPassword } from "../../src/utils/crypto.js";
import {
  DriverProfileModel,
  MetroStationModel,
  MobilityOperatorModel,
  OperatorMembershipModel,
  PickupZoneModel,
  RideModel,
  RideParticipantModel,
  RideRequestModel,
  UserModel,
  VehicleModel,
} from "../../src/models/index.js";
import {createSeededAdmin} from "./testDb.js";
export async function seedStationZoneAndRide(password="Password!234") {
  const station = await MetroStationModel.findOne({stationCode:"IDN"}) ?? await MetroStationModel.create({
    stationCode: "IDN",
    canonicalName: "Indiranagar",
    line: "purple",
    corridorId: "purple-indiranagar-whitefield",
    corridorOrder: 1,
    isCorridorEndpoint: true,
    isLineTerminus: false,
    location: { type: "Point", coordinates: [77.6408, 12.9784] },
    coordinatePrecision: "osm_gtfs_station_centroid",
    operationalStatus: "operational",
    eastboundOffsetSecondsFromIdn: 0,
    westboundOffsetSecondsFromWhtm: 1800,
    reviewState: "approved",
    sourceRef: "test-fixture",
    datasetVersion: "20261210",
    lastVerifiedAtUtc: new Date(),
  });
  const zone = await PickupZoneModel.findOne({stationCode:"IDN"}) ?? await PickupZoneModel.create({
    zoneCode: "IDN-Z1",
    stationId: station._id,
    stationCode: "IDN",
    name: "Indiranagar Bay",
    location: { type: "Point", coordinates: [77.6412, 12.9788] },
    suggestedPickupType: "auto_bay",
    vehicleSuitability: ["auto_rickshaw", "electric_auto", "shared_shuttle"],
    capacity: null,
    reviewStatus: "candidate",
    operationalStatus: "candidate",
    provenance: "test-fixture",
    sourceRef: "test-fixture",
    datasetVersion: "20261210",
  });

  const passwordHash = await hashPassword(password);
  const [pax1User,coriderUser,drvUser,opUser] = await UserModel.create(
    ["pax1","corider","drv1","op1"].map((name,i)=>({
      fullName:"Synthetic "+name,email:name+"@safety.test",passwordHash,
      role:["passenger","passenger","driver","operator"][i],status:"active",emailVerified:true
    }))
  );
  const adminUser = await createSeededAdmin("admin@safety.test");
  const op = await MobilityOperatorModel.create({
    organizationName: "Safety Shuttle Co",
    ownerUserId: opUser!._id,
    organizationCode:"safety-op", contactEmail:"op1@safety.test", operatorCategory:"shuttle_fleet",
    verificationStatus: "approved",
    operationalStatus: "active",
  });
  await OperatorMembershipModel.create({
    operatorId: op._id,
    userId: opUser!._id,
    memberRole: "owner",
    status: "active",
    permissions: ["manage_fleet", "view_analytics"],
  });

  const drvProfile = await DriverProfileModel.create({
    userId: drvUser!._id,
    driverCategory: "auto_rickshaw",
    verificationStatus: "approved",
    availabilityStatus: "available",
    operatorId: op._id,
  });
  const vehicle = await VehicleModel.create({
    ownerUserId: drvUser!._id,
    assignedDriverId: drvProfile._id,
    vehicleCategory: "auto_rickshaw",
    registrationNumber: "KA01AB9988",
    seatingCapacity: 3,
    verificationStatus: "approved",
    operationalStatus: "active",
  });
  drvProfile.activeVehicleId = vehicle._id;
  await drvProfile.save();

  const rideReq = await RideRequestModel.create({
    requestCode: "REQ-SAF-01",
    requestType: "pooled",
    dataMode: "SIMULATED",
    pickupZoneReviewStatus:"candidate", pickupZoneOperationalStatus:"candidate",
    fareSnapshot:{ totalEstimatedPaise:13500, farePolicyVersionTag:"fare-v1", quoteHash:"qh-test-1",
      routingProviderId:"synthetic_corridor", routingProvenance:"SIMULATED", provenance:"SIMULATED",
      routingDisclaimer:"Simulated", totalDistanceMeters:3500, totalDurationMinutes:12, itineraryStops:[] },
    initiatorUserId: pax1User!._id,
    participants: [
      {
        passengerUserId: pax1User!._id,
        partySize: 1,
        coarseDestinationLabel: "HAL Layout",
        dropoffPoint: { type: "Point", coordinates: [77.66, 12.96] },
        acceptedSharePaise: 6500,
        soloComparablePaise: 9000,
      },
      {
        passengerUserId: coriderUser!._id,
        partySize: 1,
        coarseDestinationLabel: "Confidential Hospital Street",
        dropoffPoint: { type: "Point", coordinates: [77.67, 12.965] },
        acceptedSharePaise: 7000,
        soloComparablePaise: 9500,
      },
    ],
    corridorId: "purple-indiranagar-whitefield",
    pickupStationId: station._id,
    pickupStationCode: "IDN",
    pickupZoneId: zone._id,
    pickupZoneCode: "IDN-Z1",
    requestedDepartureUtc: new Date(),
    expiresAtUtc: new Date(Date.now() + 600_000),
    requiredSeats: 2,
    totalEstimatedFarePaise: 13500,
    farePolicyVersionTag: "fare-v1",
    quoteHash: "qh-test-1",
    routingProviderId: "synthetic_corridor",
    routingProvenance: "SIMULATED",
    routingDisclaimer: "Simulated",
    simulationConsentGranted: true,
    status: "assigned",
    active: true,
  });

  const ride = await RideModel.create({
    rideCode: "RID-SAF-01",
    rideRequestId: rideReq._id,
    dataMode: "SIMULATED",
    rideType: "pooled",
    corridorId: "purple-indiranagar-whitefield",
    pickupStationId: station._id,
    pickupStationCode: "IDN",
    pickupZoneId: zone._id,
    pickupZoneCode: "IDN-Z1",
    pickupZoneReviewStatus: "candidate",
    pickupZoneOperationalStatus: "candidate",
    isSimulatedZoneFallback: true,
    driverProfileId: drvProfile._id,
    driverUserId: drvUser!._id,
    vehicleId: vehicle._id,
    operatorId: op._id,
    driverDisplayName: "Driver One",
    vehicleCategory: "auto_rickshaw",
    vehicleRegistrationDisplay: "KA01AB9988",
    vehicleSeatingCapacity: 3,
    requiredSeats: 2,
    status: "in_progress",
    active: true,
    aggregateVersion: 1,
    itineraryStops: [null,pax1User!._id,coriderUser!._id].map((passengerUserId,stopIndex)=>({
      passengerUserId, stopIndex, action:stopIndex?"drop_off":"pickup", displayLabel:"Synthetic stop "+stopIndex,
      distanceFromPrevMeters:stopIndex?1750:0, onboardSeatsAfter:2-stopIndex
    })),
    totalEstimatedFarePaise: 13500,
    farePolicyVersionTag: "fare-v1",
    quoteHash: "qh-test-1",
    isFictionalSimulationTariff: true,
    routingProviderId: "synthetic_corridor",
    routingProvenance: "SIMULATED",
    routingDisclaimer: "Simulated",
    totalDistanceMeters: 3500,
    totalDurationMinutes: 12,
    latestDriverLocation: {
      source: "manual_station",
      stationCode: "IDN",
      displayLabel: "Near Indiranagar (Simulated)",
      updatedAtUtc: new Date(),
      isSimulated: true,
    },
    assignedAtUtc: new Date(),
    startedAtUtc: new Date(),
  });

  const p1 = await RideParticipantModel.create({
    rideId: ride._id,
    rideRequestId: rideReq._id,
    passengerUserId: pax1User!._id,
    dataMode: "SIMULATED",
    partySize: 1,
    coarseDestinationLabel: "HAL Layout",
    dropoffPoint: { type: "Point", coordinates: [77.66, 12.96] },
    dropoffStopIndex: 1,
    estimatedFarePaise: 6500,
    soloComparablePaise: 9000,
    status: "boarded",
    active: true,
    confirmedAtUtc: new Date(),
  });

  await RideParticipantModel.create({
    rideId: ride._id,
    rideRequestId: rideReq._id,
    passengerUserId: coriderUser!._id,
    dataMode: "SIMULATED",
    partySize: 1,
    coarseDestinationLabel: "Confidential Hospital Street",
    dropoffPoint: { type: "Point", coordinates: [77.67, 12.965] },
    dropoffStopIndex: 2,
    estimatedFarePaise: 7000,
    soloComparablePaise: 9500,
    status: "boarded",
    active: true,
    confirmedAtUtc: new Date(),
  });

  return {
    pax1User: pax1User!,
    coriderUser: coriderUser!,
    drvUser: drvUser!,
    opUser: opUser!,
    adminUser,
    op,
    ride,
    p1,
  };
}
