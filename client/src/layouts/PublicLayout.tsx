import { Menu, Moon, Sun, X } from "lucide-react";
import { useState } from "react";
import { Link, Outlet } from "react-router-dom";
import { MetroPulseLogo } from "@/components/MetroPulseLogo";
import { roleHomePath } from "@/components/ProtectedRoute";
import { Button } from "@/components/ui/Button";
import { useAuth } from "@/context/AuthContext";
import { useTheme } from "@/context/ThemeContext";

export function PublicLayout() {
  const { theme, toggleTheme } = useTheme();
  const { user } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-primary-foreground"
      >
        Skip to main content
      </a>

      <header className="sticky top-0 z-30 border-b border-border bg-background/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <Link to="/">
            <MetroPulseLogo />
          </Link>

          <nav className="hidden items-center gap-5 text-sm font-medium text-muted lg:flex" aria-label="Public navigation">
            <a href="/#problem" className="hover:text-foreground">
              Overview
            </a>
            <a href="/#how-it-works" className="hover:text-foreground">
              How It Works
            </a>
            <a href="/#corridor" className="hover:text-foreground">
              Corridor
            </a>
            <a href="/#faq" className="hover:text-foreground">
              FAQ
            </a>
          </nav>

          <div className="hidden items-center gap-2 lg:flex">
            {user ? (
              <Button asChild size="sm">
                <Link to={roleHomePath(user.role)}>
                  Open {user.role} workspace
                </Link>
              </Button>
            ) : (
              <>
                <Button asChild variant="ghost" size="sm">
                  <Link to="/login">Sign In</Link>
                </Button>
                <Button asChild variant="primary" size="sm">
                  <Link to="/register">Get Started</Link>
                </Button>
              </>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </Button>
          </div>

          <div className="flex items-center gap-2 lg:hidden">
            <Button
              variant="outline"
              size="sm"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
            >
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-expanded={mobileMenuOpen}
              aria-label="Toggle navigation menu"
            >
              {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </Button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="border-t border-border bg-surface px-4 py-4 lg:hidden">
            <nav className="flex flex-col gap-3 text-sm" aria-label="Mobile public navigation">
              <a
                href="/#problem"
                onClick={() => setMobileMenuOpen(false)}
                className="py-1 text-muted hover:text-foreground"
              >
                Overview &amp; Vision
              </a>
              <a
                href="/#corridor"
                onClick={() => setMobileMenuOpen(false)}
                className="py-1 text-muted hover:text-foreground"
              >
                Indiranagar–Whitefield Corridor
              </a>
              <a
                href="/#faq"
                onClick={() => setMobileMenuOpen(false)}
                className="py-1 text-muted hover:text-foreground"
              >
                FAQ &amp; Support
              </a>
              <div className="flex gap-2 pt-2">
                {user ? (
                  <Button asChild size="sm" className="flex-1">
                    <Link to={roleHomePath(user.role)}>Open Workspace</Link>
                  </Button>
                ) : (
                  <>
                    <Button asChild variant="outline" size="sm" className="flex-1">
                      <Link to="/login">Sign In</Link>
                    </Button>
                    <Button asChild size="sm" className="flex-1">
                      <Link to="/register">Register</Link>
                    </Button>
                  </>
                )}
              </div>
            </nav>
          </div>
        )}
      </header>

      <main id="main-content" className="mx-auto min-w-0 [overflow-wrap:anywhere] w-full max-w-6xl flex-1 px-4 py-8 sm:px-6">
        
        <Outlet context={user?.role} />
      </main>

      <footer className="border-t border-border bg-surface/40 py-8 text-xs text-muted">
        <div className="mx-auto flex max-w-6xl flex-col justify-between gap-4 px-4 sm:flex-row sm:items-center sm:px-6">
          <div>
            <p className="font-semibold text-foreground">
              MetroPulse · Bengaluru Urban Mobility Platform
            </p>
            <p className="mt-1">
              Pilot Corridor: Namma Metro Purple Line (Indiranagar – Whitefield). Not affiliated with or endorsed by BMRCL.
            </p>
          </div>
          <div className="flex flex-wrap gap-4">
            <a className="font-semibold underline" href="/safety/help">Emergency help · 112</a>
            <Link to="/privacy" className="hover:text-foreground hover:underline">
              Privacy Policy (Draft)
            </Link>
            <Link to="/terms" className="hover:text-foreground hover:underline">
              Terms of Use (Draft)
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
