import { useEffect, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/services/apiClient";
import { useAuth } from "@/context/AuthContext";
import { fetchMyOperators } from "@/services/operatorService";
import { fetchMyRides, fetchDriverActiveRide } from "@/services/ridesService";
import { EmergencyGuidance } from "./SafetyPublic";

type Contact={id:string;nickname:string;contactMasked:string;ownerConsentToShare:boolean;version:number};
type Grant={id:string;status:string;expiresAtUtc:string};
type Report={id:string;summaryTitle:string;descriptionPlainText:string;status:string;version:number;publicResponses:{message:string}[]};
type Entry={id:string;status:string;subject?:string};
type Fleet={organizationName:string;approvedDriverCount:number;reportMetricsSuppressed:boolean;aggregateReportSummary?:{totalReports:number}};
const get=async<T,>(path:string,signal:AbortSignal)=>(await apiClient.get<T>(path,{signal})).data;

async function load(role:string,signal:AbortSignal){
  const prefs=await get<{preferences:{lowDataModePreferred:boolean}}>("/safety/me/preferences",signal);
  if(role==="operator"){
    const {operators}=await fetchMyOperators();
    const fleet=await Promise.all(operators.filter(o=>o.verificationStatus==="approved").map(o=>get<Fleet>("/operators/"+o._id+"/safety/readiness",signal)));
    return {...prefs,kind:"operator" as const,fleet};
  }
  if(role==="admin")return {...prefs,kind:"admin" as const,...await get<{reports:Report[]}>("/admin/safety/reports",signal)};
  const [contacts,events,reports,tickets,ride]=await Promise.all([
    get<{contacts:Contact[]}>("/safety/me/contacts",signal),
    get<{events:Entry[]}>("/safety/me/assistance",signal),
    get<{reports:Report[]}>("/safety/me/reports",signal),
    get<{tickets:Entry[]}>("/safety/me/tickets",signal),
    role==="driver"?fetchDriverActiveRide().then(r=>r.ride):fetchMyRides().then(r=>r.rides.find(x=>x.active))
  ]);
  const shares=ride?await get<{shares:Grant[]}>("/rides/"+ride.id+"/shares",signal):{shares:[] as Grant[]};
  return {...prefs,kind:"rider" as const,...contacts,...events,...reports,...tickets,...shares,ride};
}

export default function SafetyCenter(){
  const {user}=useAuth();
  return user?<Workspace key={user.id} role={user.role} id={user.id} kn={user.preferredLanguage==="kn"}/>:null;
}

function Workspace({role,id,kn}:{role:string;id:string;kn:boolean}){
  const [online,setOnline]=useState(navigator.onLine);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  const [link,setLink]=useState<{url:string;id:string}>();
  const query=useQuery({queryKey:["safety",id,role],queryFn:({signal})=>load(role,signal),
    gcTime:0,enabled:online,retry:1,retryDelay:()=>600+Math.random()*500,refetchOnWindowFocus:true,refetchOnReconnect:true});
  const {refetch}=query;
  useEffect(()=>{
    const refresh=()=>{setOnline(navigator.onLine);if(navigator.onLine&&!document.hidden)void refetch();else setLink(undefined)};
    const onSocket=(e:Event)=>{if((e as CustomEvent).detail?.event==="socket.connected")refresh()};
    window.addEventListener("offline",refresh);window.addEventListener("online",refresh);
    window.addEventListener("mp:rides-socket",onSocket);
    document.addEventListener("visibilitychange",refresh);
    return ()=>{window.removeEventListener("offline",refresh);window.removeEventListener("online",refresh);window.removeEventListener("mp:rides-socket",onSocket);document.removeEventListener("visibilitychange",refresh)};
  },[refetch]);
  const data=online&&!query.isError?query.data:undefined;
  const rider=data?.kind==="rider"?data:undefined;
  const ride=rider?.ride;
  useEffect(()=>{
    if(data)try{localStorage.setItem("mp-low-data",data.preferences.lowDataModePreferred?"1":"0")}catch{/* session only */}
  },[data]);
  const visibleGrant=rider?.shares.find(g=>g.id===link?.id&&g.status==="active"&&Date.parse(g.expiresAtUtc)>Date.now());
  useEffect(()=>{
    if(!visibleGrant)return;
    const timer=setTimeout(()=>setLink(undefined),Math.max(0,Date.parse(visibleGrant.expiresAtUtc)-Date.now()));
    return ()=>clearTimeout(timer);
  },[visibleGrant]);
  async function write(url:string,body:object={},method="post",success="Saved locally.",form?:HTMLFormElement){
    if(busy||!navigator.onLine||query.isFetching)return;
    setBusy(true);setNotice("");setLink(undefined);
    try{
      const res=await apiClient.request({method,url,data:body});
      if(url.endsWith("/shares")&&res.data.shareUrl)setLink({url:res.data.shareUrl,id:res.data.grant.id});
      if(url==="/safety/assistance"&&res.data.externalDelivered!==false)throw Error();
      form?.reset();setNotice(success);
      await refetch();
    }catch{setNotice("Action unconfirmed. Refresh before retrying. Nothing will be resent automatically.");}
    finally{setBusy(false)}
  }
  function submit(fn:(d:FormData,f:HTMLFormElement)=>void){
    return (e:FormEvent<HTMLFormElement>)=>{e.preventDefault();fn(new FormData(e.currentTarget),e.currentTarget)};
  }
  return <div className="safety">
    <h1>{kn?"ಸುರಕ್ಷತೆ ಮತ್ತು ಗೌಪ್ಯತೆ":"Safety & privacy"}</h1>
    {role==="driver"&&<strong>Park safely before using these controls.</strong>}
    <EmergencyGuidance/>
    <div role="status">{!online?"Offline · No app alert delivered.":query.isFetching?"Checking server…":query.isError?"Connection degraded · Current status unavailable.":"Online"}
      {query.dataUpdatedAt>0&&<small> · Last confirmed {new Date(query.dataUpdatedAt).toLocaleTimeString()}</small>}
      <p>{notice}</p></div>
    <button disabled={!online||busy||query.isFetching} onClick={()=>void refetch()}>Refresh status</button>
    {data&&<fieldset disabled={busy||query.isFetching}>
      <section><h2>Privacy</h2>
        <label><input type="checkbox" checked={data.preferences.lowDataModePreferred} onChange={e=>void write("/safety/me/preferences",{lowDataModePreferred:e.target.checked},"patch")}/> Low data · prefer text and lists</label>
        <p>Safety uses no GPS, map or chart. External delivery and public links are disabled.</p>
        {role==="driver"&&<button onClick={()=>void write("/drivers/me/location",{},"delete","Current location cleared.")}>Clear current location</button>}
      </section>
      {"fleet" in data&&<section><h2>Fleet readiness</h2>{!data.fleet.length&&"No approved organization available."}
        {data.fleet.map(f=><article key={f.organizationName}>{f.organizationName} · {f.approvedDriverCount} approved drivers
        <p>{f.reportMetricsSuppressed?"Report counts hidden for privacy.":"Simulated reports: "+f.aggregateReportSummary?.totalReports}</p></article>)}</section>}
      {rider&&<>
        <section><h2>Assistance drill</h2><p>Local record only. No messages, calls or location sharing. Nobody monitors this drill.</p>
        <button onClick={()=>void write("/safety/assistance",{category:"emergency_guidance",locationConsentGranted:false,rideId:ride?.id,idempotencyKey:crypto.randomUUID()},"post","Drill recorded. No help was dispatched.")}>Record simulated drill</button>
        {rider.events.filter(e=>e.status==="recorded").map(e=><button key={e.id} onClick={()=>void write("/safety/assistance/"+e.id+"/resolve")}>Close recorded drill</button>)}</section>
        <section><h2>Trusted contacts</h2><p>Use synthetic data only. Contacts remain unverified and receive nothing.</p>
          {rider.contacts.map(c=><article key={c.id}>{c.nickname} · {c.contactMasked}
            <button onClick={()=>void write("/safety/me/contacts/"+c.id,{expectedVersion:c.version,ownerConsentToShare:!c.ownerConsentToShare},"patch")}>{c.ownerConsentToShare?"Withdraw consent and revoke links":"Allow local previews"}</button>
            <button onClick={()=>void write("/safety/me/contacts/"+c.id,{},"delete")}>Remove and revoke links</button></article>)}
          <form autoComplete="off" onSubmit={submit((d,f)=>void write("/safety/me/contacts",{nickname:d.get("name"),contactValue:d.get("value"),channelType:d.get("channel"),ownerConsentToShare:d.has("consent")},"post","Contact saved.",f))}>
            <label>Nickname<input name="name" minLength={2} maxLength={60} required/></label>
            <label>Channel<select name="channel"><option value="email">Email</option><option value="phone">Phone</option></select></label>
            <label>Test address or number<input name="value" required maxLength={160}/></label>
            <label><input type="checkbox" name="consent"/> I have permission to use this contact in local previews</label>
            <button>Add contact</button></form>
        </section>
        <section><h2>Trip sharing</h2>{!ride?"No active ride.":<>
          <p>{ride.dataMode} · {ride.status} · {ride.pickupStationCode}</p>
          <p>Check the vehicle against {ride.vehicleRegistrationDisplay} before boarding. Keep boarding codes private. Candidate pickup zones are unverified. Capacity, parking and accessibility may be unknown.</p>
          {ride.dataMode==="SIMULATED"&&<form onSubmit={submit((d,f)=>void write("/rides/"+ride.id+"/shares",{consentGranted:true,scopes:["status_only"],trustedContactId:d.get("contact")||null,ttlMinutes:15,idempotencyKey:crypto.randomUUID()},"post","Preview created. No recipient notified.",f))}>
          <p>Preview shows simulated status and timestamps for up to 15 minutes. Anyone with the link on this computer can view or forward it. It will not work on another device. Revoke below.</p>
          <label>Optional contact<select name="contact"><option value="">No contact</option>{rider.contacts.filter(c=>c.ownerConsentToShare).map(c=><option value={c.id} key={c.id}>{c.nickname}</option>)}</select></label>
          <label><input type="checkbox" required/> I agree to share this status</label><button>Create local preview</button></form>}
          {link&&visibleGrant&&<button onClick={()=>navigator.clipboard.writeText(link.url).then(()=>setNotice("Copied. Clear the clipboard after use."),()=>setNotice("Copy failed."))}>Copy preview link</button>}
          {rider.shares.map(g=><article key={g.id}>{g.status} · Expires {new Date(g.expiresAtUtc).toLocaleTimeString()}
          {g.status==="active"&&<button onClick={()=>void write("/safety/shares/"+g.id+"/revoke")}>Revoke preview</button>}</article>)}</>}</section>
        <section><h2>Report an issue</h2><p>For non-emergencies only. Omit contact details and codes. Attachments unavailable.</p>
          <form autoComplete="off" onSubmit={submit((d,f)=>{
            const ticket=d.get("category")==="support";
            const input=ticket?{subject:d.get("title"),message:d.get("body"),category:"other"}:{summaryTitle:d.get("title"),description:d.get("body"),category:d.get("category")};
            void write(ticket?"/safety/tickets":"/safety/reports",{...input,rideId:d.has("ride")?ride?.id:null,idempotencyKey:crypto.randomUUID()},"post","Recorded locally.",f);
          })}>
            <label>Category<select name="category">{["unsafe_pickup","vehicle_mismatch","harassment","inappropriate_messages","accessibility_concern","service_issue","other","support"].map(c=><option value={c} key={c}>{c.replace(/_/g," ")}</option>)}</select></label>
            {ride&&<label><input type="checkbox" name="ride"/> Include this ride</label>}
            <label>Subject<input name="title" minLength={4} maxLength={140} required/></label>
            <label>Details<textarea name="body" minLength={10} maxLength={1500} required/></label><button>Submit</button>
          </form>{rider.tickets.map(t=><p key={t.id}>{t.subject} · {t.status}</p>)}
        </section>
      </>}
      {"reports" in data&&<section><h2>{role==="admin"?"Moderation queue":"Your reports"}</h2>
      {!data.reports.length&&"No reports."}
      {data.reports.map(r=><article key={r.id}><strong>{r.summaryTitle} · {r.status}</strong><p>{r.descriptionPlainText}</p>
      {r.publicResponses.map((p,i)=><p key={i}>{p.message}</p>)}
      {role==="admin"?<form onSubmit={submit((d,f)=>void write("/admin/safety/reports/"+r.id+"/transition",{expectedVersion:r.version,toStatus:d.get("to"),reason:d.get("reason"),publicReply:d.get("reply")||undefined},"post","Review updated.",f))}>
      <label>Next status<select name="to">{["under_review","awaiting_information","resolved","closed"].map(s=><option key={s}>{s}</option>)}</select></label>
      <label>Reason<input name="reason" minLength={4} maxLength={240} required/></label>
      <label>Reply to reporter<textarea name="reply" maxLength={600}/></label><button>Update review</button></form>:
      r.status==="awaiting_information"&&<form onSubmit={submit((d,f)=>void write("/safety/me/reports/"+r.id+"/reply",{message:d.get("reply")},"post","Reply saved.",f))}><label>Reply<textarea name="reply" required minLength={2} maxLength={600}/></label><button>Send reply</button></form>}
      </article>)}</section>}
    </fieldset>}
  </div>
}
