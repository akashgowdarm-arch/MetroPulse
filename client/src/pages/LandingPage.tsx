import { MotionConfig, motion } from "framer-motion";
import {
  ArrowRight,
  Building2,
  Car,
  ChevronDown,
  Compass,
  Cpu,
  Lock,
  MapPin,
  ShieldCheck,
  Users,
} from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { ApiStatusIndicator } from "@/components/ApiStatusIndicator";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { SYNTHETIC_CORRIDOR_STATIONS } from "@/features/previews/syntheticFixtures";

const FAQS = [
  {
    q: "Is MetroPulse ready for live ride booking in Bengaluru today?",
    a: "Not yet. MetroPulse is currently in Phase 3 (Frontend & Role-Based Dashboards) of an academic and pilot development roadmap. Account registration, authentication, profile management, driver/vehicle/operator onboarding, and admin verification queues are operational against the development API; live ride dispatch, forecasting models, and GTFS integration arrive in Phases 4–8.",
  },
  {
    q: "How is MetroPulse different from a standard ride-hailing app?",
    a: "Instead of waiting reactively for ride requests, MetroPulse is designed around Namma Metro station arrival waves, short-horizon demand forecasting, anti-herding driver positioning guidance, and consent-based shared micro-pooling.",
  },
  {
    q: "Does platform document review mean government-backed identity verification?",
    a: "No. Reviewing uploaded documents in MetroPulse is an internal platform onboarding step and does not constitute government-backed driving licence or transport permit verification.",
  },
  {
    q: "Are BMRCL train timings live right now?",
    a: "No public real-time BMRCL GTFS-RT stream is integrated in Phase 3. Corridor station previews use clearly labelled synthetic fixtures until Phase 4 integrates static GTFS schedules and geospatial validation.",
  },
];

export function LandingPage() {
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  return (
    <MotionConfig reducedMotion="user">
      <div className="space-y-12">
        <Alert variant="warning" title="Pilot & Academic Development Notice">
          MetroPulse is in local development for the Indiranagar–Whitefield corridor. Account onboarding and verification workflows are active; live ride dispatch, payments, and real-time metro telemetry are reserved for upcoming phases.
        </Alert>

        {/* Hero Section */}
        <motion.section
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25 }}
          className="rounded-3xl border border-border bg-surface p-6 sm:p-10"
        >
          <div className="max-w-3xl space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="primary">
                <MapPin className="h-3 w-3" />
                Bengaluru · Purple Line Pilot
              </Badge>
              <Badge variant="secondary">Predict. Connect. Move.</Badge>
            </div>

            <h1 className="text-3xl font-bold tracking-tight sm:text-4xl lg:text-5xl">
              AI-Powered Mobility Intelligence &amp; Last-Mile Connectivity
            </h1>

            <p className="text-base leading-relaxed text-muted">
              Transforming reactive last-mile transit between Namma Metro stations
              and Bengaluru neighborhoods into predictive, demand-driven
              coordination for commuters, independent auto-rickshaw drivers, and
              shared-shuttle operators.
            </p>

            <div className="flex flex-wrap gap-3 pt-2">
              <Button asChild size="lg">
                <Link to="/register?role=passenger">
                  Passenger Signup
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </Button>
              <Button asChild variant="secondary" size="lg">
                <Link to="/register?role=driver">Driver Onboarding</Link>
              </Button>
              <Button asChild variant="outline" size="lg">
                <Link to="/register?role=operator">Operator Portal</Link>
              </Button>
            </div>
          </div>
        </motion.section>

        {/* Live Platform Health */}
        <section aria-labelledby="connectivity-heading" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="connectivity-heading" className="text-lg font-semibold">
              Platform Connectivity Status
            </h2>
            <span className="text-xs text-muted">Live /api/v1/health check</span>
          </div>
          <ApiStatusIndicator />
        </section>

        {/* Problem Statement */}
        <section id="problem" aria-labelledby="problem-heading" className="space-y-4">
          <h2 id="problem-heading" className="text-2xl font-bold tracking-tight">
            Why Last-Mile Transit Around Metro Stations Needs Intelligence
          </h2>
          <div className="grid gap-4 md:grid-cols-3">
            <Card>
              <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-primary/15 text-primary">
                <Users className="h-5 w-5" />
              </div>
              <h3 className="text-base font-semibold">For Metro Commuters</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">
                Exiting trains at hubs like KR Puram, Hoodi, or Pattandur
                Agrahara often means long queues and ride cancellations. Future
                phases bring station discovery, compatible micro-pooling, and
                predictable paise-based fare estimates.
              </p>
            </Card>
            <Card>
              <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-secondary/15 text-secondary">
                <Car className="h-5 w-5" />
              </div>
              <h3 className="text-base font-semibold">
                For Independent Drivers
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">
                Drivers lack visibility into incoming rail exit waves and
                competing supply. MetroPulse is designed to provide optional,
                anti-herding positioning guidance and transparent onboarding.
              </p>
            </Card>
            <Card>
              <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-success/15 text-success">
                <Building2 className="h-5 w-5" />
              </div>
              <h3 className="text-base font-semibold">
                For Mobility Operators
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">
                Shuttle collectives and campus feeders can organize verified
                organizations, manage member invitations with strict data
                isolation, and prepare for corridor-level analytics.
              </p>
            </Card>
          </div>
        </section>

        {/* How It Works */}
        <section id="how-it-works" aria-labelledby="how-heading" className="space-y-4">
          <h2 id="how-heading" className="text-2xl font-bold tracking-tight">
            How the Platform Progresses Across Phases
          </h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              {
                step: "1. Account & Verification",
                status: "Active (Phase 2–3)",
                desc: "Role-scoped registration, JWT refresh rotation, private document upload, and administrator approval.",
                icon: ShieldCheck,
              },
              {
                step: "2. Metro & Geo Registry",
                status: "Planned (Phase 4)",
                desc: "Validated BMRCL Purple Line static schedules, pickup gates, and 2dsphere proximity queries.",
                icon: MapPin,
              },
              {
                step: "3. Demand Forecasting",
                status: "Planned (Phase 5–6)",
                desc: "5-, 15-, and 30-minute demand predictions paired with explainable driver positioning.",
                icon: Cpu,
              },
              {
                step: "4. Pooling & Dispatch",
                status: "Planned (Phase 7–8)",
                desc: "Consent-first shared rides, detour bounds, real-time Socket.IO coordination, and pilot metrics.",
                icon: Compass,
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <Card key={item.step} className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Icon className="h-5 w-5 text-primary" aria-hidden="true" />
                    <Badge
                      variant={
                        item.status.startsWith("Active") ? "success" : "simulated"
                      }
                    >
                      {item.status}
                    </Badge>
                  </div>
                  <h3 className="text-sm font-semibold">{item.step}</h3>
                  <p className="text-xs leading-relaxed text-muted">{item.desc}</p>
                </Card>
              );
            })}
          </div>
        </section>

        {/* Corridor Overview */}
        <section id="corridor" aria-labelledby="corridor-heading">
          <Card className="space-y-4">
            <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
              <div>
                <h2 id="corridor-heading" className="text-lg font-semibold">
                  Indiranagar – Whitefield (Kadugodi) Pilot Corridor
                </h2>
                <p className="text-xs text-muted">
                  16 stations along the Namma Metro Purple Line (synthetic preview list; Phase 4 validates official GTFS data).
                </p>
              </div>
              <Badge variant="simulated">Synthetic Preview Fixture</Badge>
            </div>
            <div className="flex flex-wrap gap-2">
              {SYNTHETIC_CORRIDOR_STATIONS.map((s) => (
                <span
                  key={s.stationId}
                  className="rounded-lg border border-border bg-surface-elevated px-2.5 py-1 text-xs"
                >
                  {s.order}. {s.name}
                </span>
              ))}
            </div>
          </Card>
        </section>

        {/* Trust & Safety */}
        <section aria-labelledby="trust-heading">
          <Card className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-success/15 text-success">
                <Lock className="h-5 w-5" />
              </div>
              <div>
                <h2 id="trust-heading" className="text-base font-semibold">
                  Privacy, Security &amp; Honest Operations
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-muted">
                  Access tokens stay in memory, refresh cookies use HttpOnly +
                  CSRF protection, sensitive KYC files are gated via short-lived
                  signed URLs, and emergency dispatch claims are never fabricated.
                </p>
              </div>
            </div>
            <Button asChild variant="outline" size="sm" className="shrink-0">
              <Link to="/privacy">View Draft Privacy Notice</Link>
            </Button>
          </Card>
        </section>

        {/* FAQ */}
        <section id="faq" aria-labelledby="faq-heading" className="space-y-3">
          <h2 id="faq-heading" className="text-2xl font-bold tracking-tight">
            Frequently Asked Questions
          </h2>
          <div className="space-y-2">
            {FAQS.map((item, idx) => {
              const isOpen = openFaq === idx;
              return (
                <div
                  key={item.q}
                  className="rounded-xl border border-border bg-surface"
                >
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenFaq(isOpen ? null : idx)}
                    className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-xl"
                  >
                    <span>{item.q}</span>
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 text-muted transition-transform ${
                        isOpen ? "rotate-180" : ""
                      }`}
                    />
                  </button>
                  {isOpen && (
                    <p className="border-t border-border px-5 py-3.5 text-xs leading-relaxed text-muted">
                      {item.a}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </MotionConfig>
  );
}
