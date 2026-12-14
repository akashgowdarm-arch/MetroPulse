import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Info, Route, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import type { ApiClientError } from "@/services/apiClient";
import * as disruptionsService from "@/services/disruptionsService";
import { formatIstDateTime, formatPaiseToInr } from "@/utils/format";

export function CorridorDisruptionBanner({
  stationCode,
  pickupZoneCode,
  destinationLat,
  destinationLng,
  destinationDisplayArea,
  onAlternativeConfirmed,
  compact = false,
}: {
  stationCode?: string;
  pickupZoneCode?: string;
  destinationLat?: number;
  destinationLng?: number;
  destinationDisplayArea?: string;
  onAlternativeConfirmed?: (choice: { stationCode: string; zoneCode: string }) => void;
  compact?: boolean;
}) {
  const queryClient = useQueryClient();
  const [selectedConfirmationMsg, setSelectedConfirmationMsg] = useState<string | null>(null);

  const overviewQ = useQuery({
    queryKey: ["disruptions-corridor-overview"],
    queryFn: () => disruptionsService.fetchCorridorDisruptionOverview(),
  });

  useEffect(() => {
    const handler = () => {
      void queryClient.invalidateQueries({ queryKey: ["disruptions-corridor-overview"] });
    };
    window.addEventListener("mp:disruptions-socket", handler);
    return () => window.removeEventListener("mp:disruptions-socket", handler);
  }, [queryClient]);

  const alternativesMut = useMutation({
    mutationFn: () =>
      disruptionsService.recommendDisruptionAlternatives({
        dataMode: "SIMULATED",
        stationCode: stationCode || "IDN",
        pickupZoneCode,
        destinationLat,
        destinationLng,
        destinationDisplayArea,
      }),
  });

  const selectAltMut = useMutation({
    mutationFn: (payload: {
      alternativeId: string;
      rank: number;
      quoteHash: string;
    }) =>
      disruptionsService.selectDisruptionAlternative(payload.alternativeId, {
        selectedRank: payload.rank,
        expectedQuoteHash: payload.quoteHash,
      }),
    onSuccess: (res) => {
      setSelectedConfirmationMsg(
        `Review choice confirmed: ${res.chosenOption.candidateStationCode} (${res.chosenOption.candidateZoneCode}). ${res.nextStepGuidance}`
      );
      if (onAlternativeConfirmed) {
        onAlternativeConfirmed({
          stationCode: res.chosenOption.candidateStationCode,
          zoneCode: res.chosenOption.candidateZoneCode,
        });
      }
    },
  });

  if (overviewQ.isLoading || !overviewQ.data) return null;
  const ov = overviewQ.data;
  const simActive = ov.simulatedActiveDisruptions;
  const realInfo = ov.informationalRealNotices;
  const stationImpacts = stationCode
    ? simActive.filter((d) =>
        d.affectedStationCodes.includes(stationCode.toUpperCase())
      )
    : simActive;

  return (
    <div className="space-y-2.5" data-testid="corridor-disruption-banner">
      {/* Honest real-world transit feed availability & reviewed notices */}
      <Alert
        variant={realInfo.length > 0 ? "warning" : "info"}
        title={
          realInfo.length > 0
            ? `Informational Official Advisory Present (${realInfo.length}) · Read-Only`
            : `Real BMRCL Alert Status: ${ov.realFeedStatus.corridorKnowledgeStatus.toUpperCase()}`
        }
      >
        <p className="text-xs">{ov.realFeedStatus.explanation}</p>
        {realInfo.map((notice) => (
          <div
            key={notice.disruptionCode}
            className="mt-2 rounded-lg border border-border bg-background/80 p-2 text-xs"
          >
            <div className="flex flex-wrap items-center gap-1.5 font-semibold">
              <Badge variant="warning">REAL INFORMATIONAL</Badge>
              <span>{notice.title}</span>
              <span className="font-mono text-[11px] text-muted">
                {notice.disruptionCode}
              </span>
            </div>
            <p className="mt-1 text-muted">{notice.summaryPlainText}</p>
            <p className="mt-0.5 text-[11px] text-muted">
              Publisher: {notice.publisher} · Stations:{" "}
              {notice.affectedStationCodes.join(", ")} · Effective{" "}
              {formatIstDateTime(notice.effectiveStartUtc)}
            </p>
          </div>
        ))}
      </Alert>

      {/* Isolated SIMULATED Corridor / Station Disruptions */}
      {simActive.length > 0 && (
        <Card className="border-warning/50 bg-warning/5 p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-warning" />
              <span className="text-xs font-semibold">
                Active SIMULATED Corridor Disruption{stationCode ? ` (${stationCode})` : ""}
              </span>
              <Badge variant="simulated">Mode: SIMULATED</Badge>
              {stationCode && stationImpacts.length > 0 && (
                <Badge variant="error">{stationImpacts.length} impacting {stationCode}</Badge>
              )}
            </div>
            {!compact && stationCode && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={alternativesMut.isPending}
                onClick={() => {
                  setSelectedConfirmationMsg(null);
                  alternativesMut.mutate();
                }}
              >
                <Route className="h-3.5 w-3.5" />
                {alternativesMut.isPending
                  ? "Checking Alternatives..."
                  : `Find SIMULATED Alternatives near ${stationCode}`}
              </Button>
            )}
          </div>

          <div className="space-y-1.5">
            {(stationImpacts.length > 0 ? stationImpacts : simActive).map((d) => (
              <div
                key={d.disruptionCode}
                className="rounded-lg border border-border bg-background p-2 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="font-semibold">
                    {d.title} ({d.disruptionCode})
                  </span>
                  <div className="flex items-center gap-1">
                    <Badge variant="warning">{d.incidentType}</Badge>
                    <Badge variant="simulated">{d.estimatedImpactLevel}</Badge>
                  </div>
                </div>
                <p className="mt-0.5 text-muted">{d.summaryPlainText}</p>
                <p className="mt-0.5 text-[11px] text-muted">
                  Stations: {d.affectedStationCodes.join(", ") || "Corridor"} · Restricted Bays:{" "}
                  {d.restrictedPickupZoneCodes.join(", ") || "None"}
                </p>
              </div>
            ))}
          </div>

          {alternativesMut.isError && (
            <Alert variant="error">
              {(alternativesMut.error as ApiClientError)?.message ??
                "Unable to compute disruption alternatives."}
            </Alert>
          )}

          {selectedConfirmationMsg && (
            <Alert variant="success" title="Alternative Reviewed (No Booking Confirmed)">
              <div className="flex items-center gap-1.5 text-xs">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{selectedConfirmationMsg}</span>
              </div>
            </Alert>
          )}

          {alternativesMut.data && (
            <Card className="space-y-2 border-primary/30 bg-surface p-3">
              <CardHeader className="p-0 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Info className="h-4 w-4 text-primary" />
                  <CardTitle className="text-xs">
                    Review-Only Alternatives ({alternativesMut.data.alternative.alternativeCode})
                  </CardTitle>
                </div>
                <Badge variant="simulated">
                  Assessment: {alternativesMut.data.assessment.status}
                </Badge>
              </CardHeader>
              <p className="text-[11px] text-muted">
                {alternativesMut.data.assessment.explanation}{" "}
                {alternativesMut.data.alternative.waitEstimateAvailable
                  ? ""
                  : "Wait times remain unavailable until calibrated pilot data."}
              </p>
              {alternativesMut.data.alternative.exclusionsApplied.length > 0 && (
                <p className="text-[11px] text-muted">
                  Hard exclusions: {alternativesMut.data.alternative.exclusionsApplied.join(" | ")}
                </p>
              )}
              {alternativesMut.data.alternative.options.length === 0 ? (
                <Alert variant="warning">
                  No safe unaffected pickup alternatives matched hard exclusion criteria.
                </Alert>
              ) : (
                <div className="space-y-1.5">
                  {alternativesMut.data.alternative.options.slice(0, 4).map((opt) => (
                    <div
                      key={`${opt.rank}-${opt.candidateZoneCode}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background p-2 text-xs"
                    >
                      <div className="space-y-0.5">
                        <p className="font-semibold">
                          #{opt.rank} {opt.candidateStationName} ({opt.candidateStationCode}) ·{" "}
                          {opt.candidateZoneCode}
                        </p>
                        <p className="text-[11px] text-muted">
                          ~{opt.distanceFromOriginalMeters}m from original ({opt.distanceBasis})
                          {opt.estimatedFarePaise !== null
                            ? ` · Baseline Est. ${formatPaiseToInr(opt.estimatedFarePaise)} (${opt.fareProvenance})`
                            : " · Fare est. unavailable without destination"}
                        </p>
                        <p className="text-[11px] text-muted">
                          {opt.safetyDisclaimer}
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={selectAltMut.isPending}
                        onClick={() =>
                          selectAltMut.mutate({
                            alternativeId: alternativesMut.data!.alternative._id,
                            rank: opt.rank,
                            quoteHash: opt.quoteHash,
                          })
                        }
                      >
                        <ShieldAlert className="h-3.5 w-3.5" />
                        Select for Review
                      </Button>
                    </div>
                  ))}
                </div>
              )}
              {selectAltMut.isError && (
                <Alert variant="error">
                  {(selectAltMut.error as ApiClientError)?.message ??
                    "Unable to select alternative (status may have changed)."}
                </Alert>
              )}
            </Card>
          )}
        </Card>
      )}
    </div>
  );
}
