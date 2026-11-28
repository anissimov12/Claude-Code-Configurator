/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/data/timezone.ts (the IANA time zone of the current public IP, for the TZ env flag) */

/* Claude Code prints "Resets 9pm (<zone>)" with Intl's zone, which follows the TZ variable.
 * Setting env.TZ to the zone of the IP the requests really leave from keeps the two consistent. */

/* two independent geo-IP services, plain https, no key; the first valid answer wins */
const SOURCES: { url: string; pick: (body: string) => string }[] = [
  { url: "https://ipapi.co/timezone/", pick: (b) => b.trim() },
  { url: "https://ipwho.is/?fields=timezone", pick: (b) => JSON.parse(b)?.timezone?.id ?? "" },
];

/* an unknown zone makes Intl throw - that is the whole validation */
export function isValidZone(zone: string): boolean {
  if (!/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)+$|^UTC$/.test(zone)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** zone of the public IP ("America/New_York"), or null when no service answered */
export async function detectIpZone(): Promise<string | null> {
  for (const s of SOURCES) {
    try {
      const res = await fetch(s.url, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) continue;
      const zone = s.pick(await res.text());
      if (isValidZone(zone)) return zone;
    } catch {}
  }
  return null;
}
