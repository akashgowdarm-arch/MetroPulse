import { NetworkPlanner } from "@/features/network/NetworkPlanner";
import { ArrowRight, Car, TrainFront, Users } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useOutletContext } from "react-router-dom";
import { ApiStatusIndicator } from "@/components/ApiStatusIndicator";
import { Button } from "@/components/ui/Button";
import { roleHomePath } from "@/components/ProtectedRoute";
import type { UserRole } from "@/types/auth";

function MetroFootage() {
  const video = useRef<HTMLVideoElement>(null);
  const [enabled, setEnabled] = useState(false);
  const [source, setSource] = useState("/metro.mp4");

  useEffect(() => {
    const motion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const network = (navigator as Navigator & { connection?: EventTarget & { saveData?: boolean } }).connection;
    const sync = () => setEnabled(!motion?.matches && !network?.saveData);
    sync();
    motion?.addEventListener?.("change", sync);
    network?.addEventListener?.("change", sync);
    return () => {
      motion?.removeEventListener?.("change", sync);
      network?.removeEventListener?.("change", sync);
    };
  }, []);

  useEffect(() => {
    const player = video.current;
    if (!enabled || !player) return;
    player.defaultMuted = true;
    player.muted = true;
    const resume = () => {
      if (!player.paused || document.visibilityState === "hidden") return;
      // Autoplay may require a user gesture. Keep the poster until playback starts.
      void player.play()?.catch(() => {});
    };
    if (player.readyState >= 2) resume();
    player.addEventListener("canplay", resume);
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", resume);
    document.addEventListener("click", resume, true);
    document.addEventListener("keydown", resume, true);
    document.addEventListener("touchend", resume, { passive: true });
    return () => {
      player.removeEventListener("canplay", resume);
      window.removeEventListener("pageshow", resume);
      document.removeEventListener("visibilitychange", resume);
      document.removeEventListener("click", resume, true);
      document.removeEventListener("keydown", resume, true);
      document.removeEventListener("touchend", resume);
    };
  }, [enabled, source]);

  if (!enabled) return null;
  return (
    <video ref={video} key={source} aria-hidden="true" className="mp-footage"
      muted autoPlay playsInline loop preload="auto" disablePictureInPicture
      controls={false} poster="/metro.webp" src={source}
      onError={() => {
        if (source === "/metro.mp4") setSource("/metro.webm");
        else setEnabled(false);
      }} />
  );
}

export function LandingPage() {
  const role = useOutletContext<UserRole | undefined>();
  const passenger = role === "passenger";
  return (
    <div className="space-y-10 pb-8 sm:space-y-14">
      <section id="problem" className="mp-hero mp-cinema">
        <div className="mp-copy">
          <p className="mp-line"><TrainFront size={17} /> Bengaluru · Namma Metro</p>
          <h1>From metro to<br/><span>your doorstep.</span></h1>
          <p className="mp-lead">Plan your trip across Bengaluru’s four metro lines. Explore auto pickups for the last stretch.</p>
          <div className="flex flex-wrap gap-3">
            <Button asChild size="lg">
              <Link to={role ? (passenger ? "/passenger/rides" : roleHomePath(role)) : "/login"}>
                {role ? (passenger ? "Book an auto" : "Open workspace") : "Sign in to book"} <ArrowRight size={18}/>
              </Link>
            </Button>
            {role ? <Button asChild variant="outline"><a href="#corridor">Plan a trip</a></Button> :
              <Button asChild variant="outline" size="lg"><Link to="/login?guest=1">Explore as guest</Link></Button>}
          </div>
          <p className="mt-4 text-xs font-medium text-muted">Simulation only · No real rides or payments</p>
        </div>
        <MetroFootage />
      </section>
      <NetworkPlanner passenger={passenger} />
      <section id="how-it-works">
        <h2 className="mp-title">How station pickup works</h2>
        <div className="mt-5 grid gap-4 md:grid-cols-3">
          {([
            [TrainFront,"Pick your stop","Choose where to board and get off. See which trains to take and where to change."],
            [Car,"Request an auto","Try Book Auto on the Indiranagar–Whitefield pilot. You can tell the driver where you’re going when you meet."],
            [Users,"Prefer to share?","On the pilot corridor, use Shared Pooling to compare estimated fares and detours before deciding."]
          ] as const).map(([Icon,title,body])=><div key={title} className="rounded-2xl bg-primary/5 p-6">
            <Icon className="mb-4 text-primary"/><h3 className="text-lg font-bold">{title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-muted">{body}</p>
          </div>)}
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-4 text-sm font-semibold">
          <span>Planning pickups for passengers?</span>
          <Link className="text-primary underline" to="/register?role=driver">Join as a driver</Link>
          <Link className="text-primary underline" to="/register?role=operator">Register a fleet</Link>
        </div>
      </section>
      <section id="faq">
        <h2 className="mp-title mb-4">Common questions</h2>
        {[
          ["Will an auto actually arrive?", "No. The Bengaluru pilot uses simulated rides, pickup points and demand forecasts. No driver is dispatched and no money is collected."],
          ["Can I explore without signing in?", "Yes. Explore as guest to preview the stations. Sign in to try a pickup or manage your commutes."],
          ["How does MetroPulse help drivers?", "Drivers can explore demand forecasts along the corridor and plan which station to approach before a passenger rush."]
        ].map(([q,a])=><details key={q} className="border-b border-border py-4"><summary className="cursor-pointer font-semibold">{q}</summary><p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted">{a}</p></details>)}
      </section>
      <section className="space-y-4">
        <h2 className="font-semibold">AI-Powered Mobility Intelligence &amp; Last-Mile Connectivity</h2>
        <ApiStatusIndicator />
      </section>
    </div>
  );
}
