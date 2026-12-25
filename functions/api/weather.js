const OPEN_METEO_CHISINAU_URL =
  "https://api.open-meteo.com/v1/forecast?latitude=47.0105&longitude=28.8638&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&current=temperature_2m,weather_code,wind_speed_10m&timezone=Europe%2FChisinau&forecast_days=7";

export async function onRequestGet() {
  try {
    const res = await fetch(OPEN_METEO_CHISINAU_URL, {
      headers: {
        Accept: "application/json",
        "User-Agent": "Kamelia-Nails-Weather/1.0",
      },
      cf: { cacheTtl: 1800, cacheEverything: true },
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      return Response.json(
        { ok: false, error: `Upstream weather HTTP ${res.status}` },
        { status: 502, headers: { "Cache-Control": "no-store" } }
      );
    }

    const raw = await res.json();
    const cur = raw?.current || {};
    const dailyRaw = raw?.daily || {};
    const times = Array.isArray(dailyRaw.time) ? dailyRaw.time : [];
    const codes = Array.isArray(dailyRaw.weather_code)
      ? dailyRaw.weather_code
      : Array.isArray(dailyRaw.weathercode)
        ? dailyRaw.weathercode
        : [];
    const maxTemps = Array.isArray(dailyRaw.temperature_2m_max) ? dailyRaw.temperature_2m_max : [];
    const minTemps = Array.isArray(dailyRaw.temperature_2m_min) ? dailyRaw.temperature_2m_min : [];
    const precipProbs = Array.isArray(dailyRaw.precipitation_probability_max)
      ? dailyRaw.precipitation_probability_max
      : [];

    const days = times.slice(0, 7).map((dateStr, idx) => ({
      date: String(dateStr || ""),
      code: Number(codes[idx] ?? 0),
      temp_max: maxTemps[idx] !== undefined ? Math.round(Number(maxTemps[idx])) : null,
      temp_min: minTemps[idx] !== undefined ? Math.round(Number(minTemps[idx])) : null,
      precip_prob: precipProbs[idx] !== undefined ? Number(precipProbs[idx]) : 0,
    }));

    return Response.json(
      {
        ok: true,
        data: {
          city: "Chișinău",
          timezone: "Europe/Chisinau",
          current: {
            temp: cur.temperature_2m !== undefined ? Math.round(Number(cur.temperature_2m)) : null,
            code: Number(cur.weather_code ?? cur.weathercode ?? 0),
            wind_kmh: cur.wind_speed_10m !== undefined ? Math.round(Number(cur.wind_speed_10m)) : null,
          },
          days,
        },
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "public, max-age=1800, s-maxage=1800",
        },
      }
    );
  } catch (err) {
    console.error(JSON.stringify({ route: "api/weather", error: err?.message }));
    return Response.json(
      { ok: false, error: "Prognoza meteo este temporar indisponibilă." },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}
