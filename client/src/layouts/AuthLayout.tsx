import { Moon, Sun } from "lucide-react";
import { Link, Outlet, useLocation } from "react-router-dom";
import { MetroPulseLogo } from "@/components/MetroPulseLogo";
import { Button } from "@/components/ui/Button";
import { useTheme } from "@/context/ThemeContext";

export function AuthLayout() {
  const guest = new URLSearchParams(useLocation().search).get("guest") === "1";
  const { theme, toggleTheme } = useTheme();

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="border-b border-border bg-background/90">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3 sm:px-6">
          <Link to="/">
            <MetroPulseLogo />
          </Link>
          <Button
            variant="outline"
            size="sm"
            onClick={toggleTheme}
            aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
          >
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Button>
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-6xl flex-1 items-center gap-8 px-4 py-6 lg:grid-cols-2 sm:px-6">
        {!guest && <aside className="hidden overflow-hidden rounded-3xl bg-[var(--mp-sky)] lg:block">
          <div className="p-10 pb-0">
            <p className="mp-line">Bengaluru · Namma Metro</p>
            <h2 className="mt-4 text-4xl font-extrabold">Your ride from the metro.</h2>
            <p className="mt-3 text-muted">Plan across four lines and try a simulated pickup on the Purple Line pilot.</p>
          </div>
          <img src="/purple-line.svg" width="760" height="510" alt="" />
        </aside>}
        <div className={guest ? "min-w-0 lg:col-span-2" : "min-w-0"}>
          <Outlet />
        </div>
      </main>
    </div>
  );
}
