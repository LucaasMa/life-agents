export function addHoursPreservingOffset(iso: string, hours: number): string {
  const offsetMatch = iso.match(/([+-]\d{2}:\d{2}|Z)$/);
  const offset = offsetMatch ? offsetMatch[1]! : "Z";
  const date = new Date(iso);
  const shifted = new Date(date.getTime() + hours * 60 * 60 * 1000);

  if (offset === "Z") {
    return shifted.toISOString();
  }

  const sign = offset[0] === "-" ? -1 : 1;
  const [oh, om] = offset.slice(1).split(":").map(Number);
  const offsetMinutes = sign * ((oh ?? 0) * 60 + (om ?? 0));
  const local = new Date(shifted.getTime() + offsetMinutes * 60 * 1000);

  const yyyy = local.getUTCFullYear();
  const mm = String(local.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(local.getUTCDate()).padStart(2, "0");
  const hh = String(local.getUTCHours()).padStart(2, "0");
  const min = String(local.getUTCMinutes()).padStart(2, "0");
  const ss = String(local.getUTCSeconds()).padStart(2, "0");

  return `${yyyy}-${mm}-${dd}T${hh}:${min}:${ss}${offset}`;
}

export function formatLocalDateTime(iso: string, timezone: string): string {
  const date = new Date(iso);
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: timezone,
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function formatLocalTime(iso: string, timezone: string): string {
  const date = new Date(iso);
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function getLocalDateString(date: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const y = parts.find((p) => p.type === "year")?.value ?? "1970";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

export function getLocalMinutesOfDay(date: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return h * 60 + m;
}

export function parseTimeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

export function getTimezoneOffsetString(date: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    timeZoneName: "longOffset",
  }).formatToParts(date);
  const tzName = parts.find((p) => p.type === "timeZoneName")?.value ?? "GMT+00:00";
  if (tzName === "GMT") return "+00:00";
  return tzName.replace("GMT", "");
}

export function getDayRangeIso(
  baseDate: Date,
  dayOffset: number,
  timezone: string,
): { localDate: string; startIso: string; endIso: string } {
  const target = new Date(baseDate.getTime() + dayOffset * 24 * 60 * 60 * 1000);
  const localDate = getLocalDateString(target, timezone);
  const offset = getTimezoneOffsetString(target, timezone);
  return {
    localDate,
    startIso: `${localDate}T00:00:00${offset}`,
    endIso: `${localDate}T23:59:59${offset}`,
  };
}
