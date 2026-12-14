import { Link } from "react-router-dom";
import { Button } from "@/components/ui/Button";

export function NotFoundPage() {
  return (
    <div className="flex flex-col items-center justify-center py-20 text-center">
      <p className="text-sm font-semibold text-primary">404</p>
      <h1 className="mt-2 text-2xl font-bold">Page not found</h1>
      <p className="mt-2 max-w-md text-sm text-muted">
        The route you requested is not available in the Phase 1 foundation.
      </p>
      <Button asChild className="mt-6">
        <Link to="/">Return to MetroPulse</Link>
      </Button>
    </div>
  );
}
