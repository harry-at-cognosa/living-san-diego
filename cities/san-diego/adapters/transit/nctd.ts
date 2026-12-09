import { defineAdapter } from '../../../../server/src/core/adapter.ts';
import { inBounds, type Entity } from '../../../../shared/model.ts';
import { gtfsRoutes, vehiclePositions, type GtfsRoute } from '../../../../server/src/adapters/transit/_gtfs.ts';
import { kindOf } from '../../../../server/src/adapters/transit/gtfs-rt.ts';

/**
 * NCTD's COASTER, SPRINTER and BREEZE, from the agency's feed at Swiftly. The feed is plain GTFS-realtime, but its key goes
 * in a request header, so it cannot be a "transit" entry in city.json, which is public. This is the engine's gtfs-rt feed
 * with the key taken from the environment. Dormant until NCTD_API_KEY is set. Swiftly allows 180 requests in 15 minutes;
 * one every 20 s is 45, which leaves room for a second copy of the city on the same key.
 */
const ID = 'transit-nctd', NAME = 'NCTD';
const VEHICLES = 'https://api.goswift.ly/real-time/nctd/gtfs-rt-vehicle-positions';
const GTFS = 'https://lfportal.nctd.org/staticGTFS/google_transit.zip';
let routes: { at: number; r: Record<string, GtfsRoute> } | undefined;

export default defineAdapter({
  id: ID,
  intervalMs: 20e3,
  staleAfterMs: 120e3,
  requires: ['NCTD_API_KEY'],
  async poll(ctx) {
    const d = vehiclePositions(await ctx.buffer(VEHICLES, { timeoutMs: 12e3, headers: { authorization: ctx.secret('NCTD_API_KEY')! } })), now = Date.now();
    if (!routes || now - routes.at > 24 * 3600e3) {
      // a failed download keeps yesterday's names and is tried again in an hour
      const r = await ctx.buffer(GTFS, { timeoutMs: 60e3 }).then(gtfsRoutes).catch(() => undefined);
      routes = r ? { at: now, r } : { at: now - 23 * 3600e3, r: routes?.r ?? {} };
    }
    const out: Entity[] = [];
    for (const v of d.vehicles) {
      if (!v.id || !inBounds(v.lat, v.lon, 0.05)) continue;
      // out of service: parked railcars and buses report a position with no route, and would all be drawn as buses
      if (!v.route && !v.trip) continue;
      const t = v.t ?? d.t ?? now; if (now - t > 10 * 60e3) continue;
      const r = v.route ? routes.r[v.route] : undefined, kind = kindOf(r?.type), rail = kind !== 'bus';
      const short = r?.short ?? v.route ?? '', name = r?.name || short;
      out.push({
        id: `${ID}:${v.id}`, kind, source: ID, basis: 'observed', label: rail ? name || NAME : short || NAME,
        lat: v.lat, lon: v.lon, heading: v.bearing, speed: v.speed, t, expires: now + 90e3,
        props: { route: rail ? v.route : short || v.route, routeName: name || undefined, agency: NAME, vehicle: v.label ?? v.id, color: r?.color, trip: v.trip },
      });
    }
    ctx.setEntities(out);
  },
});
