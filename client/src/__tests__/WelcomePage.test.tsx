import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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
    expect(screen.getByRole("link", { name: "Explore as guest" })).toHaveAttribute("href", "/login?guest=1");
    const station = screen.getByRole("combobox", { name: /Get off at/i });
    expect(station).toHaveDisplayValue("Indiranagar");
    fireEvent.click(screen.getByRole("button", { name: "Next station" }));
    expect(station).toHaveDisplayValue("Swami Vivekananda Road");
    fireEvent.click(screen.getByRole("button", { name: "Hoodi" }));
    expect(station).toHaveDisplayValue("Hoodi");
    fireEvent.click(screen.getByRole("button",{name:/Try a 4-line trip/i}));
    expect(station).toHaveDisplayValue("Kalena Agrahara");
    expect(screen.getByText(/3 changes/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"Reverse journey"}));
    expect(station).toHaveDisplayValue("Indiranagar");
    fireEvent.change(screen.getByRole("searchbox", {name:"Find a metro station"}),{target:{value:"Tavarekere"}});
    fireEvent.click(screen.getByRole("button",{name:"Get off here"}));
    expect(station).toHaveDisplayValue("SG Palya (Tavarekere)");
    const video = document.querySelector("video")!;
    expect(video).toHaveAttribute("src", "/metro.mp4");
    expect(video.muted).toBe(true);
    expect(video.autoplay && video.loop && video.playsInline).toBe(true);
    expect(video.controls).toBe(false);
    expect(screen.queryByRole("button", {name:/background video/i})).toBeNull();
    const play = vi.spyOn(video,"play").mockRejectedValueOnce(new Error("Blocked")).mockResolvedValue(undefined);
    fireEvent.canPlay(video);
    fireEvent.click(document.body);
    expect(play).toHaveBeenCalledTimes(2);
    fireEvent.error(video);
    expect(document.querySelector("video")).toHaveAttribute("src","/metro.webm");
  });
});
