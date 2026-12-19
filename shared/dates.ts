import type { Brief } from "./types.ts";

type When = Pick<Brief, "date" | "time" | "timezone">;

/** UTC instant for a wall-clock date and time in an IANA timezone. */
export function eventInstant(b: When): Date {
  const wall = Date.parse(`${b.date}T${b.time}:00Z`);
  const offsetAt = (t: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
      timeZone: b.timezone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
    }).formatToParts(t).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - t;
  };
  const first = wall - offsetAt(wall);
  return new Date(wall - offsetAt(first));
}

const asUtc = (date: string) => new Date(`${date}T12:00:00Z`);
export const shortDate = (date: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(asUtc(date));
export const longDate = (date: string) => new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(asUtc(date));
export const clock = (b: When) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: b.timezone, timeZoneName: "short" }).format(eventInstant(b));
