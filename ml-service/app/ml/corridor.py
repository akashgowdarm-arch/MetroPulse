from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Literal

IST_OFFSET = timedelta(hours=5, minutes=30)
IST_TZ = timezone(IST_OFFSET, name="Asia/Kolkata")
ServiceDayType = Literal["monday", "weekday", "sunday", "holiday"]


@dataclass(frozen=True)
class CorridorStation:
    station_code: str
    canonical_name: str
    corridor_order: int
    lng: float
    lat: float
    eastbound_offset_seconds: int
    westbound_offset_seconds: int
    is_corridor_endpoint: bool
    is_line_terminus: bool
    pickup_zone_count: int


@dataclass(frozen=True)
class FrequencyBand:
    service_id: ServiceDayType
    direction: str
    start_sec: int
    end_sec: int
    headway_seconds: int


def _hms_to_sec(hms: str) -> int:
    parts = [int(p) for p in hms.split(":")]
    return parts[0] * 3600 + parts[1] * 60 + (parts[2] if len(parts) > 2 else 0)


def resolve_corridor_dataset_path() -> Path:
    """Resolve the verified Phase 4 BMRCL Purple Line JSON registry."""
    here = Path(__file__).resolve()
    ml_root_data = here.parents[2] / "data" / "bmrclPurpleCorridor.json"
    server_data = here.parents[3] / "server" / "src" / "data" / "bmrclPurpleCorridor.json"
    if ml_root_data.exists():
        return ml_root_data
    if server_data.exists():
        return server_data
    raise FileNotFoundError("Could not locate verified bmrclPurpleCorridor.json dataset.")


def load_corridor_registry() -> tuple[dict, list[CorridorStation], dict[str, list[FrequencyBand]]]:
    dataset_path = resolve_corridor_dataset_path()
    raw = json.loads(dataset_path.read_text(encoding="utf-8"))

    zones_by_station: dict[str, int] = {}
    for z in raw.get("candidatePickupZones", []):
        code = str(z["stationCode"]).upper()
        zones_by_station[code] = zones_by_station.get(code, 0) + 1

    stations: list[CorridorStation] = []
    for st in raw["stations"]:
        code = str(st["stationCode"]).upper()
        coords = st["location"]["coordinates"]
        stations.append(
            CorridorStation(
                station_code=code,
                canonical_name=str(st["canonicalName"]),
                corridor_order=int(st["corridorOrder"]),
                lng=float(coords[0]),
                lat=float(coords[1]),
                eastbound_offset_seconds=int(st.get("eastboundOffsetSecondsFromIdn", 0)),
                westbound_offset_seconds=int(st.get("westboundOffsetSecondsFromWhtm", 0)),
                is_corridor_endpoint=bool(st["isCorridorEndpoint"]),
                is_line_terminus=bool(st["isLineTerminus"]),
                pickup_zone_count=zones_by_station.get(code, 0),
            )
        )
    stations.sort(key=lambda s: s.corridor_order)

    bands_by_key: dict[str, list[FrequencyBand]] = {}
    for key, band_list in raw.get("scheduleFrequencyBands", {}).items():
        bands_by_key[key] = [
            FrequencyBand(
                service_id=b["serviceId"],
                direction=b["direction"],
                start_sec=_hms_to_sec(b["startTimeLocal"]),
                end_sec=_hms_to_sec(b["endTimeLocal"]),
                headway_seconds=int(b["headwaySeconds"]),
            )
            for b in band_list
        ]

    return raw["sourceMetadata"], stations, bands_by_key


def get_ist_context(utc_dt: datetime) -> dict:
    """
    Convert UTC datetime to Asia/Kolkata components and Phase 4 04:00 IST service-day rollover.
    """
    if utc_dt.tzinfo is None:
        utc_dt = utc_dt.replace(tzinfo=timezone.utc)
    else:
        utc_dt = utc_dt.astimezone(timezone.utc)

    ist_dt = utc_dt.astimezone(IST_TZ)
    sec_since_midnight = ist_dt.hour * 3600 + ist_dt.minute * 60 + ist_dt.second

    # Service-day rollover: 00:00..03:59 IST belongs to previous transit service day
    service_ref = ist_dt - timedelta(days=1) if ist_dt.hour < 4 else ist_dt
    service_dow = service_ref.weekday()  # Python: 0=Mon .. 6=Sun
    if service_dow == 6:
        service_day_type: ServiceDayType = "sunday"
    elif service_dow == 0:
        service_day_type = "monday"
    else:
        service_day_type = "weekday"

    # Match JS getDay(): 0=Sun, 1=Mon .. 6=Sat
    js_dow = (ist_dt.weekday() + 1) % 7
    service_sec = sec_since_midnight + 86400 if ist_dt.hour < 4 else sec_since_midnight

    return {
        "service_date_ist": service_ref.strftime("%Y-%m-%d"),
        "service_day_type": service_day_type,
        "local_hour_ist": ist_dt.hour,
        "local_minute_ist": ist_dt.minute,
        "day_of_week_ist": js_dow,
        "service_seconds_ist": service_sec,
        "is_weekend": ist_dt.weekday() >= 5,
    }


def compute_corridor_headway_and_arrivals(
    station: CorridorStation,
    utc_dt: datetime,
    bands_by_key: dict[str, list[FrequencyBand]],
) -> tuple[int | None, float]:
    """
    Returns (effective_headway_seconds, expected_scheduled_arrivals_next_15m)
    across both eastbound and westbound Purple Line directions using Phase 4 ODbL bands.
    """
    ctx = get_ist_context(utc_dt)
    day_type = ctx["service_day_type"]
    now_sec = ctx["service_seconds_ist"]

    headways: list[int] = []
    arrivals_15m = 0.0

    for direction, offset in (
        ("eastbound_whitefield", station.eastbound_offset_seconds),
        ("westbound_challaghatta", station.westbound_offset_seconds),
    ):
        bands = bands_by_key.get(f"{day_type}:{direction}", [])
        for band in bands:
            start = band.start_sec + offset
            end = band.end_sec + offset
            if start <= now_sec <= end:
                headways.append(band.headway_seconds)
                arrivals_15m += 900.0 / float(band.headway_seconds)
                break

    if not headways:
        return None, 0.0
    # Harmonic/minimum active corridor headway gives combined train arrival pressure
    return int(round(sum(headways) / len(headways))), round(arrivals_15m, 3)
