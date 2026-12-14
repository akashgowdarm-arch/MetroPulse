# MetroPulse — Problem Statement

## 1. Urban Mobility Context in Bengaluru

Bengaluru's rapid urban expansion, dense IT and commercial corridors (particularly along the Indiranagar–KR Puram–Hoodi–Whitefield stretch), and heavy reliance on private vehicles create chronic peak-hour congestion. While Namma Metro's Purple Line moves large commuter volumes efficiently along the trunk rail corridor, the **last-mile segment** between metro stations and offices, campuses, and residential neighborhoods remains fragmented.

## 2. Pain Points by Stakeholder

### Metro Commuters
- Long, unpredictable queues for autos or cabs during train exit surges (e.g., at KR Puram, Hoodi, Pattandur Agrahara, and Whitefield).
- Frequent ride cancellations, surge pricing, and opaque fare negotiations for short 1.5–5 km trips.
- Limited structured, consent-based shared last-mile options heading toward common tech parks or residential clusters.

### Independent Auto-Rickshaw Drivers & Shuttle Operators
- Lack of visibility into upcoming metro arrival waves, peak station demand, and competing driver supply at nearby stations.
- High dead-mileage and unpaid idle waiting at low-demand stands while adjacent stations face unserved commuter surges.
- Absence of localized utilization and earnings analytics to plan shifts effectively.

### Enterprises, Campuses & Mobility Operators
- Difficulty coordinating feeder shuttles around metro arrivals for IT parks and colleges without real-time station demand visibility.

## 3. Architectural Hypothesis

By integrating static/scheduled metro arrival intervals, historical station demand profiles, active driver capacity, and geospatial pickup zones into a predictive coordination platform, MetroPulse aims to:
1. Reduce passenger waiting uncertainty and cancellation friction.
2. Reduce unnecessary driver idle time and uncoordinated deadheading.
3. Enable compliant, transparent micro-pooling and recurring commute matching.

All hypothesis outcomes will be evaluated strictly via measurable pilot metrics (see [PILOT_METRICS.md](PILOT_METRICS.md)).
