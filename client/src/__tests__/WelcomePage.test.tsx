import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "@/context/ThemeContext";
import { WelcomePage } from "@/pages/WelcomePage";
import * as healthService from "@/services/healthService";

describe("WelcomePage", () => {
  it("renders MetroPulse heading and displays live API health status", async () => {
    vi.spyOn(healthService, "fetchApiHealth").mockResolvedValueOnce({
      status: "ok",
      service: "metropulse-api",
      version: "0.1.0",
      environment: "test",
      timestamp: "2026-12-07T16:00:00.000Z",
      uptimeSeconds: 12,
      dataMode: "simulation",
      demoMode: true,
      dependencies: {
        database: { status: "connected", name: "metropulse_dev" },
        mlService: { status: "unavailable", modelLoaded: false },
      },
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <MemoryRouter
            future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
          >
            <WelcomePage />
          </MemoryRouter>
        </QueryClientProvider>
      </ThemeProvider>
    );

    expect(
      screen.getByText(/AI-Powered Mobility Intelligence & Last-Mile Connectivity/i)
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText(/API Status: Connected/i)).toBeInTheDocument();
    });

    expect(screen.getByText(/metropulse_dev/i)).toBeInTheDocument();
  });
});
