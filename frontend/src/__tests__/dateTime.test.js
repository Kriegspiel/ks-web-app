import { describe, expect, it, vi } from "vitest"
import { formatUtcDate, formatUtcDateTime, scheduleChoices, viewerZone } from "../utils/dateTime"

describe("date and time policy", () => {
  it("shows UTC, local calendar rollover and the offset at the instant", () => {
    expect(formatUtcDateTime("2027-01-10T00:30:00","America/Los_Angeles")).toBe(
      "2027-01-10 00:30:00 UTC · 2027-01-09 16:30:00 America/Los_Angeles (UTC−08:00)")
    expect(formatUtcDateTime("2026-04-05T12:03:12Z","Asia/Kathmandu")).toContain("17:48:12 Asia/Kathmandu (UTC+05:45)")
    expect(formatUtcDate("2026-04-05")).toBe("2026-04-05")
    expect(formatUtcDate("")).toBe("")
    expect(formatUtcDate("invalid")).toBe("invalid")
    expect(viewerZone()).toBeTruthy()
    const probe = vi.spyOn(Intl, "DateTimeFormat").mockImplementationOnce(() => { throw new Error() })
    expect(formatUtcDateTime("2026-04-05T12:03:12Z")).toBe("2026-04-05 12:03:12 UTC")
    probe.mockRestore()
  })
  it("rejects skipped local minutes and lists both repeated minutes",()=>{
    const zone="America/New_York"
    expect(scheduleChoices("", zone)).toEqual([])
    expect(scheduleChoices("2024-03-10T02:30",zone)).toEqual([])
    expect(scheduleChoices("2024-11-03T01:30",zone)).toEqual(["2024-11-03T05:30:00.000Z","2024-11-03T06:30:00.000Z"])
  })
})
