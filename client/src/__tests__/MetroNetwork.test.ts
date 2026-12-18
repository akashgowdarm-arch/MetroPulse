import { expect, it } from "vitest";
import { lines, pilot, route, serves, stations, stops } from "@/features/network/network";

it("connects every pair and uses only adjacent stops",()=>{
  expect(lines.map(l=>stops[l].length)).toEqual([37,32,16,6]);
  expect(stations).toHaveLength(88);
  expect(stations.filter(s=>serves(s).length>1)).toHaveLength(3);
  expect(Object.keys(pilot)).toEqual(stops.Purple.slice(-16));
  expect(route("Indiranagar","Kalena Agrahara").map(l=>l.line)).toEqual(lines);
  for (const from of stations) for (const to of stations) {
    let current=from;
    for (const leg of route(from,to)) {
      const seq=stops[leg.line];
      if (leg.path[0]!==current) throw Error("Broken interchange");
      for (const next of leg.path.slice(1)) {
        if (Math.abs(seq.indexOf(current)-seq.indexOf(next))!==1) throw Error("Invalid hop");
        current=next;
      }
    }
    if(current!==to) throw Error(from+" → "+to);
  }
});
