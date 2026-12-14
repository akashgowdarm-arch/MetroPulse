import {expect,test} from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("static emergency help is keyboard accessible and available offline",async({page,context})=>{
  await page.setViewportSize({width:375,height:812});
  await page.goto("/safety/help");
  await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
  await page.keyboard.press("Tab");
  await expect(page.locator('a[href="tel:112"]')).toBeFocused();
  const result=await new AxeBuilder({page}).withTags(["wcag2a","wcag2aa"]).analyze();
  expect(result.violations.map(x=>x.id)).toEqual([]);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText("Immediate danger?",{exact:false})).toBeVisible();
  await page.screenshot({path:"test-results/screenshots/offline-help.png"});
  const paths=await page.evaluate(async()=>Promise.all((await caches.keys()).map(async k=>(await (await caches.open(k)).keys()).map(r=>new URL(r.url).pathname))));
  expect(paths.flat().filter(x=>/^\/(api|safety|passenger|driver|operator|admin)\//.test(x))).toEqual([]);
});

test("local preview strips a malformed fragment and never persists it",async({page})=>{
  await page.goto("/safety/share#t=invalid-test-fragment");
  await expect(page.getByText(/Preview unavailable/)).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
  expect(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]))).not.toContain("invalid-test-fragment");
});

test("passenger drill does not replay after reconnect",async({page,context})=>{
  await page.goto("/login");
  await page.getByLabel(/Email address/i).fill(process.env.MP_TEST_EMAIL!);
  await page.getByLabel(/^Password$/i).fill(process.env.MP_TEST_PASSWORD!);
  await page.locator('button[type=submit]').first().click();
  await expect(page).toHaveURL(/\/passenger$/);
  await page.goto("/passenger/safety");
  const button=page.getByRole("button",{name:"Record simulated drill"});
  await expect(button).toBeEnabled();
  let posts=0;
  page.on("request",req=>{if(req.method()==="POST"&&req.url().endsWith("/safety/assistance"))posts++});
  await button.click();
  await expect(page.getByText(/Drill recorded/)).toBeVisible();
  await context.setOffline(true);
  await expect(page.getByText(/No app alert delivered/)).toBeVisible();
  await expect(button).toHaveCount(0);
  await context.setOffline(false);
  await expect(button).toBeEnabled();
  expect(posts).toBe(1);
  await page.getByRole("button",{name:"Close recorded drill"}).click();
  await expect(page.getByText("Saved locally.")).toBeVisible();
});

test("simulated owner creates a status-only preview, then revokes viewer access",async({page,context})=>{
  test.setTimeout(90000);
  await page.goto("/login");
  await page.getByLabel(/Email address/i).fill(process.env.MP_SHARE_EMAIL!);
  await page.getByLabel(/^Password$/i).fill(process.env.MP_TEST_PASSWORD!);
  await page.locator("button[type=submit]").first().click();
  await expect(page).toHaveURL(/\/passenger$/);
  await page.goto("/passenger/safety");
  await page.getByLabel("Nickname").fill("Synthetic fixture");
  await page.getByLabel("Test address").fill("fixture@example.invalid");
  await page.getByLabel(/I have permission/).check();
  await page.getByRole("button",{name:"Add contact"}).click();
  await expect(page.getByText(/Contact saved/)).toBeVisible();
  await page.getByLabel("Optional contact").selectOption({label:"Synthetic fixture"});
  await page.getByLabel(/I agree to share/).check();
  await page.getByRole("button",{name:"Create local preview"}).click();
  const copy=page.getByRole("button",{name:"Copy preview link"});
  await expect(copy).toBeVisible();
  await page.evaluate(()=>{
    let value="";
    Object.defineProperty(navigator,"clipboard",{value:{
      writeText:async(text:string)=>{value=text},readText:async()=>value
    }});
  });
  await copy.click();
  const url=await page.evaluate(()=>navigator.clipboard.readText());
  expect(url.startsWith("http://localhost:5173/safety/share#t=")).toBe(true);
  const viewer=await context.newPage();
  await viewer.goto(url);
  await expect(viewer.getByText("boarded")).toBeVisible();
  expect(new URL(viewer.url()).hash).toBe("");
  expect(await viewer.evaluate(()=>JSON.stringify([localStorage,sessionStorage]))).not.toContain("#t=");
  await expect(viewer.locator("body")).not.toContainText("Synthetic fixture");
  await page.getByRole("button",{name:"Revoke preview"}).click();
  await expect(copy).toHaveCount(0);
  await viewer.getByRole("button",{name:"Refresh access"}).click();
  await expect(viewer.getByText(/Preview unavailable/)).toBeVisible();
  await page.getByRole("button",{name:/Remove and revoke/}).click();
  await expect(page.getByRole("button",{name:/Remove and revoke/})).toHaveCount(0);
});

test("driver report, administrator review, operator privacy and throttled low-data comparison",async({browser})=>{
  test.setTimeout(200000);
  const accounts=JSON.parse(process.env.MP_ROLES!) as {email:string;pw:string}[];
  for(const [i,role] of ["driver","admin","operator"].entries()){
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:"block"});
    const page=await context.newPage();
    const account=accounts[[0,2,1][i]];
    try{
      await page.goto("http://localhost:5173/login");
      await page.getByLabel(/Email address/i).fill(account.email);
      await page.getByLabel(/^Password$/i).fill(account.pw);
      await page.getByRole("button",{name:/Sign In/i}).click();
      await expect(page).toHaveURL(new RegExp("/"+role+"$"));
      const safety="http://localhost:5173/"+role+"/safety";
      await page.goto(safety);
      await expect(page.getByLabel(/Low data/)).toBeEnabled();
      expect(await page.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth)).toBeLessThanOrEqual(2);
      if(role==="driver"){
        await page.getByLabel("Subject").fill("Synthetic fixture review");
        await page.getByLabel("Details").fill("Simulated pickup concern for automated review.");
        await page.getByRole("button",{name:"Submit",exact:true}).click();
        await expect(page.getByText(/Synthetic fixture review/)).toBeVisible();
        const session=await context.newCDPSession(page);
        await session.send("Network.enable");
        await session.send("Network.setCacheDisabled",{cacheDisabled:true});
        await session.send("Network.emulateNetworkConditions",{offline:false,latency:80,downloadThroughput:750000,uploadThroughput:250000});
        let bytes=0,requests=0;
        session.on("Network.loadingFinished",e=>{bytes+=e.encodedDataLength;requests++});
        for(const low of [false,true]){
          if(low){
            await page.goto(safety);
            await page.getByLabel(/Low data/).click();
            await expect(page.getByLabel(/Low data/)).toBeChecked();
            await expect(page.getByText("Saved locally.")).toBeVisible();
            await expect.poll(()=>page.evaluate(()=>localStorage.getItem("mp-low-data"))).toBe("1");
          }
          bytes=0;requests=0;
          await page.goto("http://localhost:5173/driver/demand");
          await expect(page.getByText(/Cumulative Next 15m/i)).toBeVisible();
          if(!low)await expect(page.locator(".recharts-wrapper").first()).toBeVisible();
          else await expect(page.getByRole("button",{name:/Map Overlay/i})).toBeDisabled();
          await page.waitForLoadState("networkidle",{timeout:20000});
          const heavy=await page.evaluate(()=>performance.getEntriesByType("resource").filter(e=>/BarChart-|DemandChart-|CorridorMap-/.test(e.name)).length);
          console.log("DEMAND_METRICS",JSON.stringify({low,requests,bytes,heavy}));
          if(low)expect(heavy).toBe(0);
        }
      }else if(role==="admin"){
        const report=page.locator("article").filter({hasText:"Synthetic fixture review"});
        await report.getByLabel("Reason").fill("Synthetic review started");
        await report.getByRole("button",{name:"Update review"}).click();
        await expect(report.getByText(/under_review/).first()).toBeVisible();
      }else{
        await expect(page.getByText(/Report counts hidden/)).toBeVisible();
        await expect(page.locator("body")).not.toContainText("Synthetic fixture review");
      }
    } finally {await context.close()}
  }
});
