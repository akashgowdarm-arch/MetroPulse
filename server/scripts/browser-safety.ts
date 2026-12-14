// From server/: node --import tsx scripts/browser-safety.ts [phase12.spec.ts]
import {readFileSync} from "node:fs";
import http from "node:http";
import {randomBytes} from "node:crypto";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {setTimeout as sleep} from "node:timers/promises";
import path from "node:path";
const client=path.resolve("../client");
const ml=path.resolve("../ml-service");
const token=randomBytes(32).toString("hex");
Object.assign(process.env,{NODE_ENV:"test",HOST:"127.0.0.1",CLIENT_URL:"http://localhost:5173",
  ML_SERVICE_AUTH_TOKEN:token,ML_SERVICE_URL:"http://127.0.0.1:8000",MONGODB_URI:"",
  DATA_MODE:"simulation",EMAIL_PROVIDER:"disabled",SAFETY_ALLOW_EXTERNAL_DELIVERY:"false",TRIP_SHARE_ALLOW_PUBLIC:"false",
  SUPABASE_URL:"",SUPABASE_SERVICE_ROLE_KEY:"",MODEL_REGISTRY_DIR:"artifacts/registry"});
const fixtureSource=readFileSync("../client/e2e/phase11.spec.ts","utf8");
const password=fixtureSource.split("getByLabel(/^Password$/i).fill(\"")[1]?.split('"')[0];
if(!password)throw Error("Missing synthetic login fixture");
const {connectTestDb,cleanupTestArtifacts}=await import("../tests/helpers/testDb.js");
const {seedFictionalUsers}=await import("./seed-dev.js");
const {runMetroCorridorImport}=await import("./import-metro-corridor.js");
const {createApp}=await import("../src/app.js");
const {initializeSocketServer}=await import("../src/sockets/index.js");
const api=http.createServer(createApp());
const children:ReturnType<typeof spawn>[]=[];
async function start(cmd:string,args:string[],cwd:string,url:string){
  const child=spawn(cmd,args,{cwd,windowsHide:true,stdio:"ignore"});
  children.push(child);
  for(let i=0;i<120;i++){
    if(child.exitCode!==null)throw Error("Fixture process failed "+child.exitCode);
    try{
      const r=await fetch(url,{signal:AbortSignal.timeout(3000)});
      if(r.ok&&(!url.endsWith("ready")||(await r.json()).ready))return;
    }catch{}
    await sleep(500);
  }
  throw Error("Readiness failed "+url);
}
await connectTestDb();
try{
  await seedFictionalUsers(password);
  await runMetroCorridorImport({apply:true,approveStations:true});
  const {UserModel}=await import("../src/models/index.js");
  const {hashPassword}=await import("../src/utils/crypto.js");
  const passwords=Array.from(fixtureSource.matchAll(/Password.*?fill\("([^"]+)"\)/g),m=>m[1]);
  const synthetic=Array.from(fixtureSource.matchAll(/fill\("([^"]+@[^"]+)"\)/g),m=>m[1]);
  for(const [i,role] of ["driver","operator","admin"].entries()){
    const name=role==="admin"?"dev.admin":"dev."+role+".approved";
    const existing=(await UserModel.find({role})).find(u=>u.email.replaceAll("-",".").startsWith(name));
    if(!existing || !synthetic[i]) throw Error("Missing seeded role "+role);
    existing.email=synthetic[i];existing.passwordHash=await hashPassword(passwords[i]);await existing.save();
  }
  const {seedStationZoneAndRide}=await import("../tests/helpers/safetyFixture.js");
  const active=await seedStationZoneAndRide(password);
  initializeSocketServer(api);
  api.listen(5000,"127.0.0.1");await once(api,"listening");
  console.log("API health",(await fetch("http://127.0.0.1:5000/api/v1/health")).status);
  await start(path.join(ml,".venv/Scripts/python.exe"),["-m","uvicorn","app.main:app","--host","127.0.0.1","--port","8000"],ml,"http://127.0.0.1:8000/ready");
  await start(process.execPath,["node_modules/vite/bin/vite.js","preview","--strictPort"],client,"http://127.0.0.1:5173/");
  const test=spawn(process.execPath,["node_modules/@playwright/test/cli.js","test",...process.argv.slice(2)],{
    cwd:client,windowsHide:true,stdio:"inherit",env:{...process.env,MP_ROLES:JSON.stringify(synthetic.map((email,i)=>({email,pw:passwords[i]}))),MP_TEST_PASSWORD:password,MP_SHARE_EMAIL:active.pax1User.email,MP_TEST_EMAIL:readFileSync("scripts/seed-dev.ts","utf8").match(/email: "([^"]+)"/)?.[1]}
  });
  const [code]=await once(test,"exit");
  process.exitCode=code??1;
}catch(error){console.error(error instanceof Error?error.message:"Runner failed");process.exitCode=1}finally{
  for(const proc of children)proc.kill();
  api.closeAllConnections();api.close();
  await cleanupTestArtifacts();
  console.log("Guarded browser fixtures removed");
  process.exit(process.exitCode??0);
}
