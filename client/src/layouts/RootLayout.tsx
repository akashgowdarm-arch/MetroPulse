import { Moon, Sun, TrainFront } from "lucide-react";
import { Link, Outlet } from "react-router-dom";
import { Button } from "@/components/ui/Button";
import { useAuth } from "@/context/AuthContext";
import { useTheme } from "@/context/ThemeContext";

export function RootLayout() {
  const { theme, toggleTheme } = useTheme();
  const { user } = useAuth();

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="sticky top-0 z-20 border-b border-border bg-background/85 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
          <Link to="/" className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/15 text-primary ring-1 ring-primary/30">
              <TrainFront className="h-5 w-5" />
            </div>
            <div>
              <span className="block text-base font-bold tracking-tight">
                MetroPulse
              </span>
              <span className="block text-[11px] text-muted">
                Predict. Connect. Move.
              </span>
            </div>
          </Link>

          <nav className="flex items-center gap-2 sm:gap-3" aria-label="Main navigation">
            <span className="hidden rounded-full border border-secondary/30 bg-secondary/10 px-3 py-1 text-xs font-medium text-secondary md:inline-flex">
              Phase 2 · Auth &amp; Core Backend
            </span>

            {user ? (
              <Button asChild variant="outline" size="sm">
                <Link to="/account">Account ({user.role})</Link>
              </Button>
            ) : (
              <>
                <Button asChild variant="ghost" size="sm">
                  <Link to="/login">Sign In</Link>
                </Button>
                <Button asChild variant="primary" size="sm">
                  <Link to="/register">Register</Link>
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
                <>
                  <Sun className="h-4 w-4" />
                  <span className="hidden sm:inline">Light</span>
                </>
              ) : (
                <>
                  <Moon className="h-4 w-4" />
                  <span className="hidden sm:inline">Dark</span>
                </>
              )}
            </Button>
          </nav>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6">
        <Outlet />
      </main>

      <footer className="border-t border-border py-5 text-center text-xs text-muted">
        MetroPulse · Namma Metro Purple Line Pilot (Indiranagar – Whitefield) · Bengaluru, India
      </footer>
    </div>
  );
}
