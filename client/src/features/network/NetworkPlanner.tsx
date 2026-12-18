import { useEffect, useId, useRef, useState } from "react";
import { ArrowRight, ArrowRightLeft, ChevronLeft, ChevronRight, TrainFront } from "lucide-react";
import { Link } from "react-router-dom";
import { SYNTHETIC_CORRIDOR_STATIONS as samples } from "@/features/previews/syntheticFixtures";
import { colors, lines, pilot, route, serves, stations, stops, type Line } from "./network";

export function LinePicker({line, change, disabled=false}:{line:Line; change:(value:Line)=>void; disabled?:boolean}) {
  return <div className="mp-lines" role="group" aria-label="Metro line">
    {lines.map(l=><button key={l} type="button" disabled={disabled} aria-pressed={l===line}
      style={{borderColor:l===line?colors[l]:undefined}} onClick={()=>change(l)}>
      <i style={{background:colors[l]}}/>{l}<small>{stops[l].length}</small>
    </button>)}
  </div>;
}

export function NetworkPlanner({passenger=false,guest=false,onPilot}:{
  passenger?:boolean; guest?:boolean; onPilot?:(code:string)=>void;
}) {
  const [line, setLine] = useState<Line>("Purple");
  const [end, setEnd] = useState("Indiranagar");
  const [start, setStart] = useState("Jayanagar");
  const [search,setSearch] = useState("");
  const normalize = (s:string)=>s.toLowerCase().replace(/[^a-z0-9]/g,"");
  const matches = stations.filter(s=>normalize(s).includes(normalize(search)));
  const track = useRef<HTMLDivElement>(null);
  const id = useId();
  const sequence = stops[line];
  const index = sequence.indexOf(end);
  const legs = route(start,end);
  const count = legs.reduce((n,l)=>n+l.path.length-1,0);
  const sample = samples.find(s=>s.name===end);
  const code = pilot[end];
  const other = serves(end).find(l=>l!==line);
  const choose = (name:string) => {
    if (name===start) setStart(end);
    setEnd(name);
    if (!sequence.includes(name)) setLine(serves(name)[0]!);
  };
  useEffect(()=>{
    const bar=track.current;
    const node=bar?.children[index] as HTMLElement | undefined;
    if (bar && node) bar.scrollLeft=node.offsetLeft-(bar.clientWidth-node.offsetWidth)/2;
  },[index,line]);

  return <section id="corridor" className="mp-network">
    <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
      <h2 className="mp-title">Explore Namma Metro</h2>
      <span className="flex items-center gap-2 text-sm font-medium text-muted"><TrainFront size={17}/>4 lines · {stations.length} stations · 3 interchanges</span>
    </div>
    <div className="mp-planner">
      <div className="mb-4">
        <input type="search" aria-label="Find a metro station" placeholder="Search all stations, e.g. JP Nagar" value={search}
          className="w-full rounded-xl border border-border bg-background px-4 py-3 text-base"
          onChange={e=>setSearch(e.target.value)}/>
        {search.trim() && <div className="mt-2 max-h-60 overflow-auto rounded-xl border border-border p-2">
          {!matches.length && <p className="p-3 text-sm">No station found. Try a shorter name.</p>}
          {matches.map(name=><div key={name} className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-2 text-sm last:border-none">
            <div><strong>{name}</strong><p className="text-xs text-muted">{serves(name).join(" + ")}</p></div>
            <div className="flex gap-2">
              <button type="button" className="rounded-lg bg-surface-elevated px-3 py-2" onClick={()=>{
                if(name===end) choose(start);
                else setStart(name);
                setSearch("");
              }}>Board here</button>
              <button type="button" className="rounded-lg bg-primary px-3 py-2 text-primary-foreground" onClick={()=>{choose(name);setSearch("");}}>Get off here</button>
            </div>
          </div>)}
        </div>}
      </div>
      <LinePicker line={line} change={l=>{
        setSearch(""); if (l===line) return;
        setLine(l);
        if (!stops[l].includes(end)) choose(stops[l][0]!);
      }}/>
      <div className="my-4 flex flex-wrap items-center justify-between gap-2 text-sm">
        <strong>{sequence[0]} ↔ {sequence[sequence.length-1]}</strong>
        <span className="text-xs text-muted">{line==="Pink"?"Open section · ":""}Station {index+1} of {sequence.length}</span>
      </div>
      <div className="mp-strip">
        <button type="button" aria-label="Previous station" disabled={!index} onClick={()=>choose(sequence[index-1]!)}><ChevronLeft size={18}/></button>
        <div className="mp-stops" ref={track}>
          {sequence.map(name=><button type="button" key={name} onClick={()=>choose(name)}
            aria-pressed={name===end} title={name} style={{borderColor:colors[line]}}>
            <i style={{borderColor:colors[line],background:name===end?colors[line]:undefined}}/>
            {name.split(" (")[0]}
          </button>)}
        </div>
        <button type="button" aria-label="Next station" disabled={index===sequence.length-1} onClick={()=>choose(sequence[index+1]!)}><ChevronRight size={18}/></button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 pt-4">
        <h3 className="font-bold">Plan a metro trip</h3>
        <button type="button" className="rounded-lg bg-primary/10 px-3 py-2 text-xs font-semibold text-primary" onClick={()=>{
          setSearch(""); setStart("Indiranagar"); setEnd("Kalena Agrahara"); setLine("Pink");
        }}>Try a 4-line trip →</button>
      </div>
      <div className="mp-fields">
        <label>Board at
          <select value={start} onChange={e=>setStart(e.target.value)}>
            {stations.map(s=><option key={s} disabled={s===end}>{s}</option>)}
          </select>
        </label>
        <button type="button" aria-label="Reverse journey" onClick={()=>choose(start)}><ArrowRightLeft size={18}/></button>
        <div>
          <label htmlFor={id}>{guest?"Choose a station":"Get off at"}</label>
          <select id={id} value={end} onChange={e=>choose(e.target.value)}>
            {[line,...lines.filter(l=>l!==line)].map(l=><optgroup key={l} label={l+" Line"}>{stops[l].filter(s=>l===line || (!sequence.includes(s) && serves(s)[0]===l)).map(s=><option key={s}>{s}</option>)}</optgroup>)}
          </select>
        </div>
      </div>
      <div className="mp-trip" aria-live="polite">
        <div>
          <p className="mb-3 text-sm font-bold">{count} {count===1?"stop":"stops"} · {legs.length===1?"Direct train":(legs.length-1)+(legs.length===2?" change":" changes")}</p>
          {legs.map((leg,i)=><details key={leg.line} style={{borderColor:colors[leg.line]}}>
            <summary><strong>{leg.line}</strong> · {i?"Change at ":"Board at "}{leg.path[0]} → {leg.path[leg.path.length-1]}</summary>
            <p className="mt-2 text-muted">Towards {leg.towards} · {leg.path.length-1} stops</p>
            <p className="mt-2">{leg.path.join(" → ")}</p>
          </details>)}
        </div>
        <div className="mp-exit">
          <h3 className="font-bold">{end} pickup points</h3>
          {other && <button type="button" onClick={()=>setLine(other)} className="my-1 text-sm font-semibold text-primary underline">Also on {other} Line</button>}
          {sample ? <><p className="mt-1 text-sm">{sample.pickupZones.join(" · ")}</p>
            <p className="mt-1 text-xs text-muted">Sample points · Check station signs</p></>:
            <p className="mt-1 text-sm text-muted">Pickup preview only. Confirm the auto stand at the station.</p>}
          {passenger && <Link className="mt-3 inline-flex items-center gap-2 font-semibold text-primary" to={"/passenger/rides?station="+encodeURIComponent(end)+"&line="+line}>
            {code?"Try station pickup":"Preview pickup"} <ArrowRight size={16}/></Link>}
          {code && onPilot && <a href="#pilot-map" className="mt-2 block text-sm underline" onClick={()=>onPilot(code)}>Show pilot map &amp; arrivals</a>}
        </div>
      </div>
      <p className="mt-4 text-xs text-muted">December 2026 network · Routes show station order, without live train updates. Simulated ride requests cover Indiranagar–Whitefield.</p>
    </div>
  </section>;
}
