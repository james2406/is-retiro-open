export type ParkHoursState = "open" | "closing_soon" | "closed_for_night";

export interface ParkHoursInfo {
  state: ParkHoursState;
  openTime: string;
  closeTime: string;
  /** Madrid date of the current checking window, or null outside regular hours. */
  period: string | null;
}

const madrid = new Intl.DateTimeFormat("en-US", {
  timeZone: "Europe/Madrid",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  hourCycle: "h23",
});

export function resolveParkHours(now = new Date()): ParkHoursInfo {
  const parts = madrid.formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(p => p.type === type)!.value;
  const hour = Number(part("hour"));
  const month = Number(part("month"));
  const closingHour = month >= 4 && month <= 9 ? 24 : 22;
  const closed = hour < 6 || hour >= closingHour;
  return {
    state: closed ? "closed_for_night" : hour === closingHour - 1 ? "closing_soon" : "open",
    openTime: "06:00",
    closeTime: closingHour === 24 ? "00:00" : "22:00",
    period: closed ? null : `${part("year")}-${part("month")}-${part("day")}`,
  };
}
