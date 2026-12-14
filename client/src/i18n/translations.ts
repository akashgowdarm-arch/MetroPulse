import type { PreferredLanguage } from "@/types/auth";

export const TRANSLATIONS: Record<
  PreferredLanguage,
  {
    appTagline: string;
    signIn: string;
    register: string;
    signOut: string;
    profileTitle: string;
    sessionsTitle: string;
    verificationStatus: string;
    languageLabel: string;
    saveChanges: string;
    navHome: string;
    navStations: string;
    navProfile: string;
    navSettings: string;
    navDrivers: string;
    navVehicles: string;
    navVerification: string;
    navOrganizations: string;
    navMembers: string;
    navUsers: string;
    navOperators: string;
    navAuditLogs: string;
    lowNetworkBanner: string;
    pilotNotice: string;
    rideSimulatedBanner: string;
    rideConfirmDispatch: string;
    ridePickupCodeLabel: string;
    ridePrivateChatLabel: string;
    rideNotificationsTitle: string;
    commuteSimulatedBanner: string;
    commutePlannerTitle: string;
    commuteConfirmPerOccurrence: string;
    disruptionUnknownBanner: string;
    disruptionSimulatedBanner: string;
    navDisruptions: string;
    analyticsTitle: string;
    analyticsEstimateBanner: string;
    navAnalytics: string;
  }
> = {
  en: {
    appTagline: "Predict. Connect. Move.",
    signIn: "Sign In",
    register: "Get Started",
    signOut: "Sign Out",
    profileTitle: "Profile & Preferences",
    sessionsTitle: "Active Sessions & Security",
    verificationStatus: "Verification Status",
    languageLabel: "Preferred Language",
    saveChanges: "Save Changes",
    navHome: "Overview",
    navStations: "Corridor Stations",
    navProfile: "Profile",
    navSettings: "Settings",
    navDrivers: "Driver Queue",
    navVehicles: "Vehicles",
    navVerification: "Verification",
    navOrganizations: "Organizations",
    navMembers: "Members",
    navUsers: "Users",
    navOperators: "Operator Queue",
    navAuditLogs: "Audit Logs",
    lowNetworkBanner: "Low-data list mode avoids loading map tiles until requested.",
    pilotNotice:
      "Academic & pilot development build — live ride dispatch, real-time train tracking and payments are not yet active.",
    rideSimulatedBanner:
      "Simulated Ride Coordination Only — No real driver dispatched and no payment due.",
    rideConfirmDispatch: "Confirm Simulated Dispatch",
    ridePickupCodeLabel: "One-Time Pickup Boarding Code",
    ridePrivateChatLabel: "Private Driver-to-Party Chat",
    rideNotificationsTitle: "Ride & Mobility Notifications",
    commuteSimulatedBanner:
      "SIMULATED Recurring Schedules Only — Preferences & dated occurrences never guarantee a vehicle or create payable subscriptions.",
    commutePlannerTitle: "Recurring Commutes (Indiranagar–Whitefield)",
    commuteConfirmPerOccurrence: "Review Quote & Confirm Occurrence",
    disruptionUnknownBanner:
      "Live BMRCL alert feed is unavailable — real-world corridor status is unknown outside reviewed informational notices.",
    disruptionSimulatedBanner:
      "SIMULATED disruption active — no real metro incident claimed and no vehicles dispatched.",
    navDisruptions: "Disruption Ops",
    analyticsTitle: "Mobility Performance & Estimated Fare Analytics",
    analyticsEstimateBanner:
      "Estimate-only descriptive metrics — no payouts, cash settlements, or income guarantees are implied.",
    navAnalytics: "Analytics & Pilot",
  },
  kn: {
    appTagline: "ಮುನ್ಸೂಚಿಸಿ. ಸಂಪರ್ಕಿಸಿ. ಚಲಿಸಿ.",
    signIn: "ಸೈನ್ ಇನ್",
    register: "ಖಾತೆ ತೆರೆಯಿರಿ",
    signOut: "ಸೈನ್ ಔಟ್",
    profileTitle: "ಪ್ರೊಫೈಲ್ ಮತ್ತು ಆದ್ಯತೆಗಳು",
    sessionsTitle: "ಸಕ್ರಿಯ ಸೆಷನ್‌ಗಳು ಮತ್ತು ಭದ್ರತೆ",
    verificationStatus: "ಪರಿಶೀಲನಾ ಸ್ಥಿತಿ",
    languageLabel: "ಆದ್ಯತೆಯ ಭಾಷೆ",
    saveChanges: "ಬದಲಾವಣೆಗಳನ್ನು ಉಳಿಸಿ",
    navHome: "ಅವಲೋಕನ",
    navStations: "ಮೆಟ್ರೋ ನಿಲ್ದಾಣಗಳು",
    navProfile: "ಪ್ರೊಫೈಲ್",
    navSettings: "ಸೆಟ್ಟಿಂಗ್‌ಗಳು",
    navDrivers: "ಚಾಲಕರ ಸರದಿ",
    navVehicles: "ವಾಹನಗಳು",
    navVerification: "ಪರಿಶೀಲನೆ",
    navOrganizations: "ಸಂಸ್ಥೆಗಳು",
    navMembers: "ಸದಸ್ಯರು",
    navUsers: "ಬಳಕೆದಾರರು",
    navOperators: "ಆಪರೇಟರ್ ಸರದಿ",
    navAuditLogs: "ಆಡಿಟ್ ಲಾಗ್‌ಗಳು",
    lowNetworkBanner: "ಕಡಿಮೆ ಡೇಟಾ ಪಟ್ಟಿ ಮೋಡ್ ನಕ್ಷೆ ಟೈಲ್‌ಗಳನ್ನು ಲೋಡ್ ಮಾಡುವುದಿಲ್ಲ.",
    pilotNotice:
      "ಪೈಲಟ್ ಅಭಿವೃದ್ಧಿ ಆವೃತ್ತಿ — ಲೈವ್ ರೈಡ್ ಬುಕಿಂಗ್ ಮತ್ತು ಪಾವತಿಗಳು ಇನ್ನೂ ಸಕ್ರಿಯವಾಗಿಲ್ಲ.",
    rideSimulatedBanner:
      "ಸಿಮ್ಯುಲೇಟೆಡ್ ರೈಡ್ ಸಮನ್ವಯ ಮಾತ್ರ — ನೈಜ ವಾಹನ ಕಳುಹಿಸಲಾಗುವುದಿಲ್ಲ ಮತ್ತು ಯಾವುದೇ ಪಾವತಿ ಬಾಕಿ ಇಲ್ಲ.",
    rideConfirmDispatch: "ಸಿಮ್ಯುಲೇಟೆಡ್ ರೈಡ್ ದೃಢೀಕರಿಸಿ",
    ridePickupCodeLabel: "ಒಂದು-ಬಾರಿ ಪಿಕ್‌ಅಪ್ ಕೋಡ್",
    ridePrivateChatLabel: "ಖಾಸಗಿ ಚಾಲಕ-ಪ್ರಯಾಣಿಕ ಚಾಟ್",
    rideNotificationsTitle: "ರೈಡ್ ಮತ್ತು ಚಲನಶೀಲತೆ ಅಧಿಸೂಚನೆಗಳು",
    commuteSimulatedBanner:
      "ಸಿಮ್ಯುಲೇಟೆಡ್ ಪುನರಾವರ್ತಿತ ಪ್ರಯಾಣ ಯೋಜನೆಗಳು ಮಾತ್ರ — ವಾಹನ ಅಥವಾ ಶುಲ್ಕದ ಖಾತರಿಯಿಲ್ಲ.",
    commutePlannerTitle: "ಪುನರಾವರ್ತಿತ ಪ್ರಯಾಣ ವೇಳಾಪಟ್ಟಿಗಳು",
    commuteConfirmPerOccurrence: "ದರ ಪರಿಶೀಲಿಸಿ ಮತ್ತು ದೃಢೀಕರಿಸಿ",
    disruptionUnknownBanner:
      "ಲೈವ್ BMRCL ಎಚ್ಚರಿಕೆ ಫೀಡ್ ಲಭ್ಯವಿಲ್ಲ — ಪರಿಶೀಲಿಸಿದ ಮಾಹಿತಿ ಪ್ರಕಟಣೆಗಳ ಹೊರಗೆ ನಿಜವಾದ ಮಾರ್ಗ ಸ್ಥಿತಿ ತಿಳಿದಿಲ್ಲ.",
    disruptionSimulatedBanner:
      "ಸಿಮ್ಯುಲೇಟೆಡ್ ಅಡಚಣೆ ಸಕ್ರಿಯವಾಗಿದೆ — ಯಾವುದೇ ನಿಜವಾದ ವಾಹನ ಕಳುಹಿಸಲಾಗಿಲ್ಲ.",
    navDisruptions: "ಅಡಚಣೆ ನಿರ್ವಹಣೆ",
    analyticsTitle: "ಕಾರ್ಯಕ್ಷಮತೆ ಮತ್ತು ಅಂದಾಜು ಶುಲ್ಕ ವಿಶ್ಲೇಷಣೆ",
    analyticsEstimateBanner:
      "ಅಂದಾಜು ವಿವರಣಾತ್ಮಕ ಅಂಕಿಅಂಶಗಳು ಮಾತ್ರ — ಯಾವುದೇ ನಿಜವಾದ ಪಾವತಿ ಅಥವಾ ಆದಾಯ ಖಾತರಿ ಇಲ್ಲ.",
    navAnalytics: "ವಿಶ್ಲೇಷಣೆ ಮತ್ತು ಪೈಲಟ್",
  },
};

export function getTranslator(lang: PreferredLanguage = "en") {
  return TRANSLATIONS[lang] ?? TRANSLATIONS.en;
}
