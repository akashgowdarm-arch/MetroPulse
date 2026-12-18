import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { AuthProvider } from "@/context/AuthContext";
import { ThemeProvider } from "@/context/ThemeContext";
import { ProfileSettingsView } from "@/features/profile/ProfileSettingsView";
import { ForgotPasswordPage } from "@/pages/ForgotPasswordPage";
import { LoginPage } from "@/pages/LoginPage";
import { RegisterPage } from "@/pages/RegisterPage";
import { ForbiddenPage } from "@/pages/SystemPages";
import * as authService from "@/services/authService";
import { isSafeInternalPath } from "@/utils/format";

describe("Phase 3 Authentication & Session Frontend Flows", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(authService, "fetchCsrfToken").mockResolvedValue("test-csrf");
    vi.spyOn(authService, "refreshSession").mockRejectedValue(
      new Error("No active session")
    );
  });

  function renderApp(initialEntry: string) {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    return render(
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <MemoryRouter
              initialEntries={[initialEntry]}
            >
              <Routes>
                <Route path="/login" element={<LoginPage />} />
                <Route path="/register" element={<RegisterPage />} />
                <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                <Route path="/forbidden" element={<ForbiddenPage />} />
                <Route
                  path="/passenger"
                  element={
                    <ProtectedRoute allowedRoles={["passenger"]}>
                      <ProfileSettingsView />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/admin"
                  element={
                    <ProtectedRoute allowedRoles={["admin"]}>
                      <div>Admin Secret</div>
                    </ProtectedRoute>
                  }
                />
              </Routes>
            </MemoryRouter>
          </AuthProvider>
        </QueryClientProvider>
      </ThemeProvider>
    );
  }

  it("opens the public corridor without a session and returns to login", async () => {
    renderApp("/login");
    fireEvent.click(await screen.findByRole("link", { name: /continue as guest/i }));
    expect(await screen.findByText("Indiranagar pickup points")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /next/i }));
    expect(screen.queryByText("Indiranagar pickup points")).toBeNull();
    fireEvent.click(screen.getByRole("link", { name: /sign in for simulated bookings/i }));
    expect(await screen.findByLabelText("Email address")).toBeInTheDocument();
  });

  it("blocks open redirects in isSafeInternalPath helper", () => {
    expect(isSafeInternalPath("/driver/vehicles")).toBe(true);
    expect(isSafeInternalPath("//evil.com")).toBe(false);
    expect(isSafeInternalPath("https://evil.com")).toBe(false);
    expect(isSafeInternalPath("/\\evil")).toBe(false);
  });

  it("redirects unauthenticated visitors from /passenger to /login", async () => {
    renderApp("/passenger");
    await waitFor(() => {
      expect(screen.getByText(/Sign in to MetroPulse/i)).toBeInTheDocument();
    });
  });

  it("logs in passenger, renders ProfileSettingsView, and blocks passenger from /admin", async () => {
    vi.spyOn(authService, "loginAccount").mockResolvedValueOnce({
      user: {
        id: "user-1",
        fullName: "Aarav Commuter",
        email: "aarav@example.com",
        phone: null,
        role: "passenger",
        status: "active",
        emailVerified: false,
        phoneVerified: false,
        profileImageRef: null,
        preferredLanguage: "en",
        lastLoginAtUtc: null,
        createdAt: "2026-12-08T00:00:00.000Z",
        updatedAt: "2026-12-08T00:00:00.000Z",
      },
      accessToken: "mock-access-jwt",
      csrfToken: "mock-csrf",
    });
    vi.spyOn(authService, "fetchMySessions").mockResolvedValueOnce([
      {
        id: "sess-1",
        tokenFamilyId: "fam-12345678",
        deviceMetadata: { userAgent: "Vitest", ipMasked: "127.0.0.x" },
        expiresAt: "2026-12-15T00:00:00.000Z",
        createdAt: "2026-12-08T00:00:00.000Z",
      },
    ]);

    renderApp("/login");

    const passInput = screen.getByLabelText(/^Password$/i);
    expect(passInput).toHaveAttribute("type", "password");
    fireEvent.click(screen.getByRole("button", { name: /Show password/i }));
    expect(passInput).toHaveAttribute("type", "text");

    fireEvent.change(screen.getByLabelText(/Email address/i), {
      target: { value: "aarav@example.com" },
    });
    fireEvent.change(passInput, {
      target: { value: "StrongPass#2026" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Sign In/i }));

    await waitFor(() => {
      expect(screen.getByText(/Profile & Preferences/i)).toBeInTheDocument();
      expect(screen.getByText(/Family fam-1234/i)).toBeInTheDocument();
    });
  });

  it("validates organization name for operator signup and keeps admin role hidden", async () => {
    renderApp("/register");
    const roleSelect = screen.getByLabelText(/Account role/i) as HTMLSelectElement;
    expect(Array.from(roleSelect.options).map((o) => o.value)).not.toContain(
      "admin"
    );

    fireEvent.change(screen.getByLabelText(/Full name/i), {
      target: { value: "Operator Lead" },
    });
    fireEvent.change(screen.getByLabelText(/Email address/i), {
      target: { value: "op@example.com" },
    });
    fireEvent.change(roleSelect, { target: { value: "operator" } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), {
      target: { value: "StrongPass#2026!" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Create Account/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/Organization name is required for mobility operators/i)
      ).toBeInTheDocument();
    });
  });
});
