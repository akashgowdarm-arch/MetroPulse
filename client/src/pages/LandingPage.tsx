import { ArrowRight, Pause, Play, Car, ChevronLeft, ChevronRight, MapPin, TrainFront, Users } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useOutletContext } from "react-router-dom";
import { ApiStatusIndicator } from "@/components/ApiStatusIndicator";
import { Button } from "@/components/ui/Button";
import { roleHomePath } from "@/components/ProtectedRoute";
import type { UserRole } from "@/types/auth";
import { SYNTHETIC_CORRIDOR_STATIONS as stops } from "@/features/previews/syntheticFixtures";

function MetroFootage() {
  const video = useRef<HTMLVideoElement>(null);
  const [enabled, setEnabled] = useState(false);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const motion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const network = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    const sync = () => setEnabled(!motion?.matches && !network?.saveData);
    sync();
    motion?.addEventListener?.("change", sync);
    return () => motion?.removeEventListener?.("change", sync);
  }, []);

  if (!enabled) return null;
  return (
    <>
      <video ref={video} aria-hidden="true" className="mp-footage" muted autoPlay
        playsInline loop preload="metadata" poster="/metro.webp" src="/metro.mp4"
        onPlaying={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onError={() => setEnabled(false)} />
      <button type="button" className="mp-motion" aria-label={playing ? "Pause background video" : "Play background video"}
        onClick={() => {
          const player = video.current;
          if (!player) return;
          if (player.paused) void player.play().catch(() => setPlaying(false));
          else player.pause();
        }}>
        {playing ? <Pause size={16}/> : <Play size={16}/>}
      </button>
    </>
  );
}

export function LandingPage() {
  const role = useOutletContext<UserRole | undefined>();
  const [index, select] = useState(0);
  const rail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const track = rail.current;
    if (track) track.scrollLeft = (index + .5) * track.scrollWidth / stops.length - track.clientWidth / 2;
  }, [index]);
  const stop = stops[index]!;
  const passenger = role === "passenger";
  return (
    <div className="space-y-10 pb-8 sm:space-y-14">
      <section id="problem" className="mp-hero mp-cinema">
        <div className="mp-copy">
          <p className="mp-line"><TrainFront size={17} /> Bengaluru · Purple Line</p>
          <h1>From metro to<br/><span>your doorstep.</span></h1>
          <p className="mp-lead">Choose your station, find a pickup point and try booking an auto. Share your destination at pickup.</p>
          <div className="flex flex-wrap gap-3">
            <Button asChild size="lg">
              <Link to={role ? (passenger ? "/passenger/rides" : roleHomePath(role)) : "/login"}>
                {role ? (passenger ? "Book an auto" : "Open workspace") : "Sign in to book"} <ArrowRight size={18}/>
              </Link>
            </Button>
            {role ? <Button asChild variant="outline"><a href="#corridor">See stations</a></Button> :
              <Button asChild variant="outline" size="lg"><Link to="/login?guest=1">Explore as guest</Link></Button>}
          </div>
          <p className="mt-4 text-xs font-medium text-muted">Simulation only · No real rides or payments</p>
        </div>
        <MetroFootage />
      </section>
      <section id="corridor">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="mp-title">Explore the Purple Line</h2>
          <span className="text-sm text-muted">{stops.length} stations · Simulated pickup points</span>
        </div>
        <div className="mt-5 rounded-3xl border border-border bg-surface p-5 sm:p-8">
          <div className="flex justify-between text-sm font-semibold"><span>Indiranagar</span><span>Whitefield</span></div>
          <div className="mp-rail" ref={rail}>
            {stops.map((s,i) => <button key={s.stationId} type="button" aria-label={s.name} aria-pressed={index === i} title={s.name} onClick={()=>select(i)} />)}
          </div>
          <div className="mt-3 grid items-center gap-5 border-t border-border pt-5 md:grid-cols-2">
            <div>
              <label htmlFor="pilot-stop" className="mp-line">Station {index+1} of {stops.length}</label>
              <div className="mt-2 flex items-center gap-2">
                <select className="h-12 min-w-0 flex-1 rounded-xl border border-border bg-background px-3 font-semibold" id="pilot-stop" value={index} onChange={e=>select(Number(e.target.value))}>
                  {stops.map((s,i)=><option value={i} key={s.stationId}>{s.name}</option>)}
                </select>
                <Button variant="outline" className="w-11 px-0" aria-label="Previous station" disabled={!index} onClick={()=>select(index-1)}><ChevronLeft size={18}/></Button>
                <Button variant="outline" className="w-11 px-0" aria-label="Next station" disabled={index===stops.length-1} onClick={()=>select(index+1)}><ChevronRight size={18}/></Button>
              </div>
            </div>
            <div aria-live="polite" className="space-y-2 text-sm md:pl-6">
              {stop.pickupZones.map(zone=><p key={zone} className="flex items-center gap-2"><MapPin className="shrink-0 text-primary" size={17}/>{zone}</p>)}
              <p className="text-muted">Nearby · {stop.nearbyHubs.join(", ")}</p>
            </div>
          </div>
        </div>
      </section>
      <section id="how-it-works">
        <h2 className="mp-title">How station pickup works</h2>
        <div className="mt-5 grid gap-4 md:grid-cols-3">
          {([
            [TrainFront,"Pick your stop","Choose the station where you’ll leave the metro. Check the suggested pickup points."],
            [Car,"Request an auto","Select Book Auto to simulate a pickup. You can tell the driver where you’re going when you meet."],
            [Users,"Prefer to share?","Use Shared Pooling to compare estimated fares and detours before deciding."]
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
