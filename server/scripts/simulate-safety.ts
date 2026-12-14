import { performance } from "node:perf_hooks";
import assert from "node:assert/strict";
import {
  constantTimeHexEquals,
  digestContactValue,
  digestShareToken,
  generateOpaqueShareToken,
} from "../src/modules/safety/safetyTokens.service.js";
import { VERIFIED_BENGALURU_EMERGENCY_GUIDANCE } from "../src/modules/safety/safetyPolicy.service.js";

function createRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

async function main() {
  if(process.env.NODE_ENV === "production") throw Error("Local synthetic test only");
  const seed = 4212;
  const rng = createRng(seed);
  const startMs = performance.now();

  // 1. Validate 256-bit opaque share token generation, uniqueness, and HMAC digest stability
  const seenTokens = new Set<string>();
  const seenDigests = new Set<string>();
  const latenciesMs: number[] = [];

  for (let i = 0; i < 200; i++) {
    const t0 = performance.now();
    const raw = generateOpaqueShareToken();
    const digest = digestShareToken(raw);
    const t1 = performance.now();
    latenciesMs.push(t1 - t0);

    assert.equal(raw.length >= 43, true, "Token must encode 256 bits in base64url");
    assert.equal(digest.length, 64, "SHA-256 HMAC digest must be 64 hex chars");
    assert.equal(seenTokens.has(raw), false);
    assert.equal(seenDigests.has(digest), false);
    assert.equal(constantTimeHexEquals(digest, digestShareToken(raw)), true);
    seenTokens.add(raw);
    seenDigests.add(digest);
  }

  // 2. Contact digest privacy invariant
  const contactDigestA = digestContactValue("phone:+919845001122");
  const contactDigestB = digestContactValue("phone:+919845001123");
  assert.notEqual(contactDigestA, contactDigestB);
  assert.equal(contactDigestA.includes("9845001122"), false);

  // 3. Verify static Bengaluru emergency guidance provenance entries
  const keys = VERIFIED_BENGALURU_EMERGENCY_GUIDANCE.map((g) => g.dialValue);
  for (const expected of ["112"]) {
    assert.equal(keys.includes(expected), true, `Missing verified emergency dial value: ${expected}`);
  }

  // 4. Exercise real MongoDB expiry and concurrent leases with test-only grants.
  if(process.env.NODE_ENV!=="test") throw Error("Run via npm run simulate:safety");
  const {connectTestDb,cleanupTestArtifacts}=await import("../tests/helpers/testDb.js");
  const {TripShareGrantModel}=await import("../src/models/index.js");
  const {runSafetyWorkerTick,runSafetyReconciliationSweep}=await import("../src/modules/safety/safetyReconciliation.service.js");
  const {evaluateExternalSafetyGate}=await import("../src/modules/safety/safetyPolicy.service.js");
  const {Types}=await import("mongoose");
  const batches=[];
  await connectTestDb();
  try {
    const gate=await evaluateExternalSafetyGate();
    assert.equal(gate.externalDeliveryAllowed,false);
    assert.equal(gate.publicShareAllowed,false);
    assert.equal(gate.effectiveMode,"SIMULATED");
    const now=new Date();
    const leases=await Promise.all([runSafetyWorkerTick(now),runSafetyWorkerTick(now)]);
    assert.equal(leases.filter(l=>l.acquired).length,1);
    for (const count of [100,1000]){
      const start=performance.now();
      await TripShareGrantModel.insertMany(Array.from({length:count},(_,idx)=>({
        shareCode:"SYN-"+count+"-"+idx,ownerRole:"driver",ownerUserId:new Types.ObjectId(),
        rideId:new Types.ObjectId(),tokenDigest:digestShareToken(generateOpaqueShareToken()),
        consentGrantedAtUtc:new Date(now.getTime()-600000),
        expiresAtUtc:new Date(now.getTime()-1-Math.floor(rng()*5000))
      })));
      let expired=0,sweeps=0;
      do {
        const batch=await runSafetyReconciliationSweep({dryRun:false,nowUtc:now});
        expired+=batch.expiredGrants;sweeps++;
        if (!batch.expiredGrants)break;
      }while(sweeps<=count);
      assert.equal(expired,count);
      assert.equal(await TripShareGrantModel.countDocuments({active:true}),0);
      batches.push({count,sweeps,expired,insertAndCleanupMs:Math.round(performance.now()-start)});
    }
  }finally{await cleanupTestArtifacts()}
  const sortedLat = [...latenciesMs].sort((a, b) => a - b);
  const p95 = sortedLat[Math.min(sortedLat.length - 1, Math.floor(sortedLat.length * 0.95))];
  const totalMs = Number((performance.now() - startMs).toFixed(2));

  console.log(
    JSON.stringify(
      {
        seed,
        tokensTested: seenTokens.size,
        contactDigestsIsolated: true,
        verifiedEmergencyNumbers: keys,
        batches,
        p95TokenHmacMs: Number(p95.toFixed(4)),
        totalRuntimeMs: totalMs,
        failClosedExternalDelivery: true,
      },
      null,
      2
    )
  );
}

await main();
