import { NextResponse } from "next/server";

/**
 * Weather for the *visitor's* location.
 *
 * Hosting platforms attach the visitor's approximate location to each request,
 * so no permission prompt or third-party geo service is needed:
 *   - Netlify: `x-nf-geo` (base64-encoded JSON with city / latitude / longitude)
 *   - Vercel:  `x-vercel-ip-latitude` / `-longitude` / `-city`
 * We read whichever is present and fetch the weather from open-meteo (free, keyless).
 *
 * When no location is available (localhost), we DON'T invent a city — we return
 * `{ current: null, city: "your town" }`, and the panel shows "your town" with a
 * "-" temperature.
 */
export const dynamic = "force-dynamic"; // per-visitor: reads geo headers

type Geo = { lat: number; lon: number; city: string | null };

function decodeBase64(value: string): string {
  return Buffer.from(value, "base64").toString("utf-8");
}

function readNetlifyGeo(h: Headers): Geo | null {
  const raw = h.get("x-nf-geo");
  if (!raw) return null;
  try {
    const text = raw.trim().startsWith("{") ? raw : decodeBase64(raw);
    const geo = JSON.parse(text);
    const lat = Number(geo?.latitude);
    const lon = Number(geo?.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    return { lat, lon, city: typeof geo?.city === "string" && geo.city ? geo.city : null };
  } catch {
    return null;
  }
}

function readVercelGeo(h: Headers): Geo | null {
  const lat = Number(h.get("x-vercel-ip-latitude"));
  const lon = Number(h.get("x-vercel-ip-longitude"));
  if (!h.get("x-vercel-ip-latitude") || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const cityHeader = h.get("x-vercel-ip-city");
  let city: string | null = null;
  if (cityHeader) {
    try {
      city = decodeURIComponent(cityHeader);
    } catch {
      city = cityHeader;
    }
  }
  return { lat, lon, city };
}

export async function GET(request: Request) {
  const geo = readNetlifyGeo(request.headers) ?? readVercelGeo(request.headers);

  // No location available — don't guess.
  if (!geo) {
    return NextResponse.json({ current: null, city: "your town" });
  }

  const city = geo.city ?? "your town";

  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${geo.lat}&longitude=${geo.lon}&current=temperature_2m,weather_code`;
    // Cache per-coordinate for 10 min so repeat visitors from the same city
    // don't each trigger a fresh upstream call.
    const r = await fetch(url, { next: { revalidate: 600 } });
    if (!r.ok) return NextResponse.json({ current: null, city });
    const d = await r.json();
    return NextResponse.json({ current: d.current ?? null, city });
  } catch {
    return NextResponse.json({ current: null, city });
  }
}
