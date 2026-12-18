// Passenger service snapshot, 18 Dec 2026. No train times or real-time service claims.
// Sources: https://nammametro.org/ and https://www.jica.go.jp/english/overseas/india/information/press/2026/1587234_70871.html
export const lines = ["Purple", "Green", "Yellow", "Pink"] as const;
export type Line = typeof lines[number];
export const colors: Record<Line,string> = { Purple:"#9652e8", Green:"#10aa75", Yellow:"#f3b915", Pink:"#f05994" };
export const stops: Record<Line,string[]> = {
  Purple: [
    "Challaghatta",
    "Kengeri",
    "Kengeri Bus Terminal",
    "Pattanagere",
    "Jnanabharathi",
    "Rajarajeshwari Nagar",
    "Pantharapalya - Nayandahalli",
    "Mysuru Road",
    "Deepanjali Nagar",
    "Attiguppe",
    "Vijayanagar",
    "Sri Balagangadharanatha Swamiji Station, Hosahalli",
    "Magadi Road",
    "Krantivira Sangolli Rayanna Railway Station",
    "Majestic (Nadaprabhu Kempegowda Station)",
    "Sir M. Visvesvaraya Station, Central College",
    "Dr. B. R. Ambedkar Station, Vidhana Soudha",
    "Cubbon Park",
    "MG Road (Mahatma Gandhi Road)",
    "Trinity",
    "Halasuru",
    "Indiranagar",
    "Swami Vivekananda Road",
    "Baiyappanahalli",
    "Benniganahalli",
    "Krishnarajapura (KR Puram)",
    "Singayyanapalya",
    "Garudacharapalya",
    "Hoodi",
    "Seetharamapalya",
    "Kundalahalli",
    "Nallurhalli",
    "Sri Sathya Sai Hospital",
    "Pattandur Agrahara",
    "Kadugodi Tree Park",
    "Hopefarm Channasandra",
    "Whitefield (Kadugodi)"
  ],
  Green: [
    "Madavara",
    "Chikkabidarakallu",
    "Manjunathanagara",
    "Nagasandra",
    "Dasarahalli",
    "Jalahalli",
    "Peenya Industry",
    "Peenya",
    "Goraguntepalya",
    "Yeshwanthpur",
    "Sandal Soap Factory",
    "Mahalakshmi",
    "Rajajinagar",
    "Mahakavi Kuvempu Road",
    "Srirampura",
    "Mantri Square Sampige Road",
    "Majestic (Nadaprabhu Kempegowda Station)",
    "Chickpete",
    "Krishna Rajendra Market",
    "National College",
    "Lalbagh",
    "Southend Circle",
    "Jayanagar",
    "RV Road (Rashtreeya Vidyalaya Road)",
    "Banashankari",
    "JP Nagar (Jaya Prakash Nagar)",
    "Yelachenahalli",
    "Konanakunte Cross",
    "Doddakallasandra",
    "Vajarahalli",
    "Thalaghattapura",
    "Silk Institute"
  ],
  Yellow: [
    "RV Road (Rashtreeya Vidyalaya Road)",
    "Ragigudda",
    "Jayadeva Hospital",
    "BTM Layout",
    "Central Silk Board",
    "Bommanahalli",
    "Hongasandra",
    "Kudlu Gate",
    "Singasandra",
    "Hosa Road",
    "Beratena Agrahara",
    "Electronic City",
    "Infosys Foundation Konappana Agrahara",
    "Huskur Road",
    "Biocon Hebbagodi",
    "Delta Electronics Bommasandra"
  ],
  Pink: [
    "Kalena Agrahara",
    "Hulimavu",
    "Bilekahalli-IIMB (IIM Bangalore)",
    "NS Palya-JP Nagar 4th Phase",
    "Jayadeva Hospital",
    "SG Palya (Tavarekere)"
  ],
};
export const stations = [...new Set(lines.flatMap(line => stops[line]))].sort();
export const serves = (station:string) => lines.filter(line => stops[line].includes(station));

// Only the reviewed pilot has API station codes. Never invent dispatch IDs.
export const pilot: Record<string,string> = {
  "Indiranagar": "IDN",
  "Swami Vivekananda Road": "SVRD",
  "Baiyappanahalli": "BYPH",
  "Benniganahalli": "JTPM",
  "Krishnarajapura (KR Puram)": "KRAM",
  "Singayyanapalya": "MDVP",
  "Garudacharapalya": "GDCP",
  "Hoodi": "DKIA",
  "Seetharamapalya": "VWIA",
  "Kundalahalli": "KDNH",
  "Nallurhalli": "VDHP",
  "Sri Sathya Sai Hospital": "SSHP",
  "Pattandur Agrahara": "ITPL",
  "Kadugodi Tree Park": "KDGD",
  "Hopefarm Channasandra": "UWVL",
  "Whitefield (Kadugodi)": "WHTM",
};
export type Leg = { line:Line; path:string[]; towards:string };
export function route(from:string, to:string): Leg[] {
  if (from === to || !stations.includes(from) || !stations.includes(to)) return [];
  const queue = [from];
  const prev = new Map<string,{station:string; line:Line}>();
  for (const station of queue) {
    if (station === to) break;
    for (const line of serves(station)) {
      const sequence = stops[line];
      const i = sequence.indexOf(station);
      for (const next of [sequence[i-1], sequence[i+1]]) {
        if (!next || next === from || prev.has(next)) continue;
        prev.set(next,{station,line});
        queue.push(next);
      }
    }
  }
  const result: Leg[] = [];
  for (let end = to; end !== from;) {
    const step = prev.get(end);
    if (!step) return [];
    const { station, line } = step;
    const seq = stops[line];
    const towards = seq[seq.indexOf(end) > seq.indexOf(station) ? seq.length-1 : 0]!;
    if (result[0]?.line === line) result[0].path.unshift(station);
    else result.unshift({line, path:[station,end], towards});
    end = station;
  }
  return result;
}
