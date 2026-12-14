import { Moon, Sun } from "lucide-react";
import { Link, Outlet } from "react-router-dom";
import { MetroPulseLogo } from "@/components/MetroPulseLogo";
import { Button } from "@/components/ui/Button";
import { useTheme } from "@/context/ThemeContext";

export function AuthLayout() {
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

      <main className="mx-auto flex w-full max-w-5xl flex-1 items-center justify-center px-4 py-10 sm:px-6">
        <div className="w-full">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
