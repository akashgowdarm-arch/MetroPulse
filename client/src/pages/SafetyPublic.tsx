import { useEffect, useState } from "react";
import "./safety.css";

export function EmergencyGuidance() {
  return <section className="safety emergency" aria-label="Emergency guidance">
    <h2>Immediate danger? Call 112</h2>
    <p lang="kn">ತುರ್ತು ಪರಿಸ್ಥಿತಿಯಲ್ಲಿ 112 ಗೆ ಕರೆ ಮಾಡಿ. ಮೆಟ್ರೋಪಲ್ಸ್ ಯಾರಿಗೂ ಸಂದೇಶ ಕಳುಹಿಸುವುದಿಲ್ಲ.</p>
    <p>Use your phone directly. Opening the dialer does not confirm a call. MetroPulse cannot dispatch help or notify contacts.</p>
    <a className="dial" href="tel:112">Open dialer · 112</a>
    <small>India · Police, fire and medical emergencies · Ministry of Home Affairs, ERSS · Checked 14 Dec 2026</small>
  </section>;
}

type Preview = { isSimulated: boolean; expiresAtUtc: string; rideSummary: {status:string; pickupStationCode?:string} };
export function Viewer({token}:{token:string}) {
  const [view,setView]=useState<Preview>();
  const [message,setMessage]=useState("Checking local preview…");
  const [revision,refresh]=useState(0);
  useEffect(()=>{
    const abort=new AbortController();
    let timer:number;
    const hide=()=>{abort.abort();setView(undefined);setMessage("Preview hidden. Refresh to check access.");};
    const check=async()=>{
      const url=new URL((import.meta.env.VITE_API_URL || "http://localhost:5000/api/v1")+"/safety/share/exchange");
      if(!token || !["localhost","127.0.0.1","[::1]"].includes(url.hostname) || !navigator.onLine) throw Error();
      const response=await fetch(url,{method:"POST",credentials:"omit",referrerPolicy:"no-referrer",cache:"no-store",redirect:"error",headers:{"Content-Type":"application/json"},body:JSON.stringify({token}),signal:abort.signal});
      if(!response.ok) throw Error();
      const data:Preview=await response.json();
      const remaining=Date.parse(data.expiresAtUtc)-Date.now();
      if(!data.isSimulated || !(remaining>0) || abort.signal.aborted) throw Error();
      setView(data);
      timer=window.setTimeout(hide,Math.min(remaining,15000));
    };
    setView(undefined);
    check().catch(()=>{if(!abort.signal.aborted)setMessage("Preview unavailable. Check the connection or request a new link.");});
    window.addEventListener("offline",hide);
    window.addEventListener("pagehide",hide);
    document.addEventListener("visibilitychange",hide);
    return ()=>{abort.abort();clearTimeout(timer);window.removeEventListener("offline",hide);window.removeEventListener("pagehide",hide);document.removeEventListener("visibilitychange",hide);};
  },[revision,token]);
  return <main className="safety mx-auto max-w-xl p-5"><h1>Simulated trip preview</h1>
    <section aria-live="polite">{view?<><h2>{view.rideSummary.status}</h2><p>{view.rideSummary.pickupStationCode}</p><p>Snapshot only · Expires {new Date(view.expiresAtUtc).toLocaleTimeString()}</p></>:message}
    <button onClick={()=>refresh(x=>x+1)}>Refresh access</button></section><EmergencyGuidance/></main>;
}
