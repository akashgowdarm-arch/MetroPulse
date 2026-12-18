import {
  Bell,
  Building2,
  BarChart3,
  CalendarClock,
  AlertTriangle,
  Car,
  ClipboardCheck,
  Compass,
  FileText,
  Home,
  LogOut,
  MapPin,
  Menu,
  Moon,
  Settings,
  Shield,
  Sun,
  UserCheck,
  Users,
  Wifi,
  X,
} from "lucide-react";
import { useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { MetroPulseLogo } from "@/components/MetroPulseLogo";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { Breadcrumbs } from "@/components/ui/StateViews";
import { useAuth } from "@/context/AuthContext";
import { useTheme } from "@/context/ThemeContext";
import { useAuthenticatedSocket } from "@/hooks/useAuthenticatedSocket";
import { getTranslator } from "@/i18n/translations";
import type { UserRole } from "@/types/auth";
import { cn } from "@/utils/cn";

interface NavItem {
  to: string;
  label: string;
  icon: typeof Home;
  end?: boolean;
}

function getRoleNavItems(role: UserRole): NavItem[] {
  switch (role) {
    case "passenger":
      return [
        { to: "/passenger", label: "Home", icon: Home, end: true },
        { to: "/passenger/stations", label: "Stations & Map", icon: MapPin },
        { to: "/passenger/rides", label: "Rides & Pooling", icon: Compass },
        { to: "/passenger/commutes", label: "Recurring Commutes", icon: CalendarClock },
        { to: "/passenger/notifications", label: "Notifications", icon: Bell },
        { to: "/passenger/support", label: "Support", icon: Shield },
        { to: "/passenger/profile", label: "Profile & Sessions", icon: Settings },
      ];
    case "driver":
      return [
        { to: "/driver", label: "Driver Home", icon: Home, end: true },
        { to: "/driver/profile", label: "Driver Profile", icon: UserCheck },
        { to: "/driver/vehicles", label: "Vehicles", icon: Car },
        { to: "/driver/verification", label: "Verification & Docs", icon: ClipboardCheck },
        { to: "/driver/demand", label: "Demand Intelligence", icon: Compass },
        { to: "/driver/positioning", label: "Positioning", icon: MapPin },
        { to: "/driver/rides", label: "Rides & Offers", icon: FileText },
        { to: "/driver/earnings", label: "Analytics & Fare Est.", icon: BarChart3 },
        { to: "/driver/settings", label: "Account & Sessions", icon: Settings },
      ];
    case "operator":
      return [
        { to: "/operator", label: "Operator Home", icon: Home, end: true },
        { to: "/operator/organizations", label: "Organizations", icon: Building2 },
        { to: "/operator/members", label: "Members & Invites", icon: Users },
        { to: "/operator/verification", label: "Verification & Docs", icon: ClipboardCheck },
        { to: "/operator/fleet", label: "Fleet & Supply", icon: Car },
        { to: "/operator/analytics", label: "Fleet Analytics", icon: BarChart3 },
        { to: "/operator/settings", label: "Account & Sessions", icon: Settings },
      ];
    case "admin":
      return [
        { to: "/admin", label: "Admin Overview", icon: Home, end: true },
        { to: "/admin/metro", label: "Metro & Zones", icon: MapPin },
        { to: "/admin/forecast", label: "Forecast & ML", icon: Compass },
        { to: "/admin/positioning", label: "Positioning Ops", icon: Car },
        { to: "/admin/pooling", label: "Pooling Ops", icon: Users },
        { to: "/admin/rides", label: "Ride Ops", icon: Car },
        { to: "/admin/commutes", label: "Commute Ops", icon: CalendarClock },
        { to: "/admin/disruptions", label: "Disruption Ops", icon: AlertTriangle },
        { to: "/admin/analytics", label: "Analytics & Pilot", icon: BarChart3 },
        { to: "/admin/users", label: "Users", icon: Users },
        { to: "/admin/drivers", label: "Driver Queue", icon: UserCheck },
        { to: "/admin/vehicles", label: "Vehicle Queue", icon: Car },
        { to: "/admin/operators", label: "Operator Queue", icon: Building2 },
        { to: "/admin/audit-logs", label: "Audit Logs", icon: FileText },
        { to: "/admin/planning", label: "Planned Modules", icon: Compass },
        { to: "/admin/settings", label: "Account & Sessions", icon: Settings },
      ];
  }
}

export function DashboardLayout() {
  const { user, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { status: socketStatus, lastError: socketError } = useAuthenticatedSocket();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [statusModalOpen, setStatusModalOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  if (!user) return null;

  const navItems = getRoleNavItems(user.role);
  navItems.splice(1,0,{to:`/${user.role}/safety`,label:"Safety & privacy",icon:Shield});
  const t = getTranslator(user.preferredLanguage);
  const activeItem =
    navItems.find((item) =>
      item.end ? location.pathname === item.to : location.pathname.startsWith(item.to)
    ) ?? navItems[0];

  const handleLogout = async () => {
    await logout();
    navigate("/login", { replace: true });
  };

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-border bg-surface lg:flex">
        <div className="border-b border-border px-5 py-4">
          <Link to="/">
            <MetroPulseLogo subtitle={`${user.role.toUpperCase()} CONSOLE`} />
          </Link>
        </div>

        <nav className="flex-1 space-y-1 p-3" aria-label={`${user.role} sidebar navigation`}>
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  cn(
                    "flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-medium transition-colors",
                    isActive
                      ? "bg-primary/15 text-primary ring-1 ring-primary/30"
                      : "text-muted hover:bg-surface-elevated hover:text-foreground"
                  )
                }
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        <div className="border-t border-border p-4 text-xs">
          <p className="truncate font-semibold">{user.fullName}</p>
          <p className="truncate text-[11px] text-muted">{user.email}</p>
          <Button
            variant="outline"
            size="sm"
            data-testid="sign-out-button"
            className="mt-3 w-full"
            onClick={() => void handleLogout()}
          >
            <LogOut className="h-3.5 w-3.5" />
            {t.signOut}
          </Button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile workspace navigation"
        >
          <div
            className="fixed inset-0 bg-black/60"
            onClick={() => setSidebarOpen(false)}
          />
          <aside className="relative z-50 flex w-72 max-w-[85vw] flex-col border-r border-border bg-surface p-4">
            <div className="mb-4 flex items-center justify-between">
              <MetroPulseLogo subtitle={user.role.toUpperCase()} />
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setSidebarOpen(false)}
                aria-label="Close navigation drawer"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <nav className="flex-1 space-y-1 overflow-y-auto">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    onClick={() => setSidebarOpen(false)}
                    className={({ isActive }) =>
                      cn(
                        "flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium",
                        isActive
                          ? "bg-primary/15 text-primary"
                          : "text-muted hover:bg-surface-elevated hover:text-foreground"
                      )
                    }
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </nav>
            <Button
              variant="outline"
              size="sm"
              className="mt-4 w-full"
              onClick={() => void handleLogout()}
            >
              <LogOut className="h-4 w-4" />
              {t.signOut}
            </Button>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 border-b border-border bg-background/90 backdrop-blur">
          <div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <Button
                variant="outline"
                size="sm"
                className="lg:hidden"
                onClick={() => setSidebarOpen(true)}
                aria-label="Open navigation menu"
              >
                <Menu className="h-4 w-4" />
              </Button>
              <div className="min-w-0">
                <Breadcrumbs
                  items={[
                    { label: "MetroPulse", to: "/" },
                    { label: user.role },
                    { label: activeItem.label },
                  ]}
                />
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Badge className="hidden sm:inline-flex" variant={user.status === "active" ? "success" : "error"}>
                {user.role} · {user.status}
              </Badge>

              <Button
                variant="outline"
                size="sm"
                onClick={() => setStatusModalOpen(true)}
                aria-label="System notifications and realtime link status"
              >
                <Bell className="h-4 w-4" />
                <span className="hidden sm:inline">Status</span>
              </Button>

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
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6">
          <Outlet />
          {user.role === "passenger" && <div aria-hidden="true" className="h-24 lg:hidden"/>}
        </main>
        {user.role === "passenger" && (
          <nav aria-label="Passenger shortcuts" className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-4 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden">
            {([[Home,"Home",""],[MapPin,"Stations","/stations"],[Car,"Rides","/rides"],[Shield,"Support","/support"]] as const).map(([Icon,label,path])=>
              <NavLink key={label} end to={"/passenger"+path} className={({isActive})=>cn("flex flex-col items-center gap-1 py-3 text-xs font-semibold",isActive?"bg-primary/10 text-primary":"text-muted")}>
                <Icon size={20}/>{label}
              </NavLink>)}
          </nav>
        )}
      </div>

      <Modal
        open={statusModalOpen}
        onClose={() => setStatusModalOpen(false)}
        title="Notifications & Real-Time Connection"
        description="Check the connection for ride updates."
      >
        <div className="space-y-4 text-xs">
          <div className="flex items-center justify-between rounded-xl border border-border bg-surface-elevated p-3">
            <div className="flex items-center gap-2">
              <Wifi
                className={cn(
                  "h-4 w-4",
                  socketStatus === "connected" ? "text-success" : "text-warning"
                )}
              />
              <span>Real-time updates</span>
            </div>
            <Badge
              variant={socketStatus === "connected" ? "success" : "warning"}
            >
              {socketStatus}
            </Badge>
          </div>
          {socketError && (
            <p className="text-error">Socket error: {socketError}</p>
          )}
          <div className="rounded-xl border border-dashed border-border p-4 text-muted">
            If the connection drops, refresh your ride status when you’re back online.
          </div>
        </div>
      </Modal>
    </div>
  );
}
