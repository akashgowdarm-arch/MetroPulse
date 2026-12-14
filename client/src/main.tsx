import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { EmergencyGuidance, Viewer } from "./pages/SafetyPublic";
import "./index.css";

const root=createRoot(document.getElementById("root")!);
const path=location.pathname.replace(/\/+$/, "");
if(path==="/safety/share"){
  const token=new URLSearchParams(location.hash.slice(1)).get("t") || "";
  history.replaceState(null,"",path);
  root.render(<Viewer token={token}/>);
} else if(path==="/safety/help"){
  root.render(<main className="mx-auto max-w-xl p-5"><h1 className="mb-4 text-2xl font-bold">MetroPulse emergency help</h1><EmergencyGuidance/></main>);
} else {
  import("./App").then(({default:App})=>root.render(<StrictMode><App/></StrictMode>));
}
