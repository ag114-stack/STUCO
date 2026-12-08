// Human text for `RevealCodeRes.valid_times` (API Part 2 §7.3, e.g. "Mon–Thu 14:00–17:00"),
// built from `offers.valid_slots` (0005_offers.sql:34-35; ValidSlot in @stuco/core). Display
// only: whether the offer is valid right now is decided in SQL (`outside_valid_times`).

import { z } from "zod";
import { WEEKDAY_VALUES, type Weekday } from "@stuco/core/domain/checks.ts";
import { ValidSlot } from "@stuco/core/schemas/business.ts";

const DAY_LABEL: Readonly<Record<Weekday, string>> = {
  mon: "Mon",
  tue: "Tue",
  wed: "Wed",
  thu: "Thu",
  fri: "Fri",
  sat: "Sat",
  sun: "Sun",
};

function hhmm(time: string): string {
  return time.slice(0, 5);
}

/** "Mon–Thu", "Mon, Wed", "Every day"; runs of three or more days become a range. */
export function formatDays(days: readonly Weekday[]): string {
  const indexes = [...new Set(days.map((d) => WEEKDAY_VALUES.indexOf(d)))].sort((a, b) => a - b);
  if (indexes.length === WEEKDAY_VALUES.length) return "Every day";
  const parts: string[] = [];
  for (let i = 0; i < indexes.length;) {
    let j = i;
    while (j + 1 < indexes.length && indexes[j + 1] === indexes[j]! + 1) j += 1;
    const first = DAY_LABEL[WEEKDAY_VALUES[indexes[i]!]!];
    const last = DAY_LABEL[WEEKDAY_VALUES[indexes[j]!]!];
    if (j - i >= 2) parts.push(`${first}–${last}`);
    else for (let k = i; k <= j; k += 1) parts.push(DAY_LABEL[WEEKDAY_VALUES[indexes[k]!]!]);
    i = j + 1;
  }
  return parts.join(", ");
}

/**
 * `[{ days: ["mon","tue","wed","thu"], from: "14:00", to: "17:00" }]` → "Mon–Thu 14:00–17:00".
 * Several slots are joined with "; ". An empty list means "whenever the branch is open" and
 * returns null, as does anything that is not a valid slot list.
 */
export function formatValidTimes(raw: unknown): string | null {
  const parsed = z.array(ValidSlot).safeParse(raw);
  if (!parsed.success || parsed.data.length === 0) return null;
  return parsed.data.map((s) => `${formatDays(s.days)} ${hhmm(s.from)}–${hhmm(s.to)}`).join("; ");
}
