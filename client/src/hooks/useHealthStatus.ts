import { useQuery } from "@tanstack/react-query";
import { fetchApiHealth } from "@/services/healthService";
import type { HealthResponse } from "@/types/health";
import type { ApiClientError } from "@/services/apiClient";

export function useHealthStatus() {
  return useQuery<HealthResponse, ApiClientError>({
    queryKey: ["api-health"],
    queryFn: fetchApiHealth,
    retry: 1,
    refetchInterval: 30_000,
    staleTime: 10_000,
  });
}
