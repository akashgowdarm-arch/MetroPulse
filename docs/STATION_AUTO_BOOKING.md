# Station-only auto booking

The passenger workspace opens to **Station Pickup**. Choose the current supported
metro station, then tap **Book Auto**. The site does not ask for a destination,
calculate a fare, or require a second confirmation. The passenger tells the
driver their destination in person. Shared planning remains a separate tab.

The authenticated passenger endpoint `POST /api/v1/rides/requests/station-auto`
accepts only a station code and a retry key. It resolves a station pickup bay,
does not store a destination point, and uses the existing driver offer lifecycle.
Only eligible available autos (including electric autos) within 2 km of the bay
are considered. The existing offer engine contacts one driver at a time and can
try another after a decline or expiry. Passengers see cancellation, no-driver,
and assignment states in the existing ride panel.

The database preserves its existing numeric snapshot format for compatibility:
`station_pickup_only` provenance denotes no fare or route. The station booking UI
and driver offer UI must not interpret the internal zero as a free-ride quote.

This runs only in **SIMULATED** mode, on stations currently in the configured demo
corridor. It neither calls real drivers nor expands the corridor to Pattanagere.
The public static preview is not changed by this feature branch.
