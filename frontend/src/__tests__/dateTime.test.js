import { describe, expect, it, vi } from "vitest"
import { timestampParts, scheduleChoices, utcDate, viewerZone } from "../utils/dateTime"

describe("date and time policy", () => {
  it("uses the UTC calendar day for membership, including legacy and offset timestamps", () => {
    expect(utcDate("2026-04-03T23:09:06.731000")).toBe("2026-04-03")
    expect(utcDate("2026-04-04T01:09:06+02:00")).toBe("2026-04-03")
    expect(utcDate("2026-04-03")).toBe("2026-04-03")
    expect(utcDate("invalid")).toBeUndefined()
    expect(utcDate(undefined)).toBeUndefined()
  })
  it("shows UTC, local calendar rollover and the offset at the instant", () => {
    expect(timestampParts("2027-01-10T00:30:00", "America/Los_Angeles")).toEqual({
      iso: "2027-01-10T00:30:00.000Z", utc: "2027-01-10 00:30:00 UTC",
      local: "2027-01-09 16:30:00 Los Angeles", detail: "America/Los_Angeles (UTC−08:00)",
    })
    expect(timestampParts("2026-04-05T12:03:12Z", "Asia/Kathmandu")).toMatchObject({
      local: "2026-04-05 17:48:12 Kathmandu", detail: "Asia/Kathmandu (UTC+05:45)",
    })
    expect(timestampParts("2026-04-05T12:03:12Z", "America/Argentina/Buenos_Aires").local).toBe("2026-04-05 09:03:12 Buenos Aires")
    expect(viewerZone()).toBeTruthy()
    const probe = vi.spyOn(Intl, "DateTimeFormat").mockImplementationOnce(() => { throw new Error() })
    expect(timestampParts("2026-04-05T12:03:12Z")).toEqual({ iso: "2026-04-05T12:03:12.000Z", utc: "2026-04-05 12:03:12 UTC" })
    probe.mockRestore()
  })
  it("keeps repeated local times distinct using the offset on that side of the transition", () => {
    const zone = "America/New_York"
    const [early, late] = scheduleChoices("2024-11-03T01:30", zone).map(iso => timestampParts(iso, zone))
    expect(early.local).toBe(late.local)
    expect(early.detail).toBe("America/New_York (UTC−04:00)")
    expect(late.detail).toBe("America/New_York (UTC−05:00)")
  })
  it("rejects skipped local minutes and lists both repeated minutes",()=>{
    const zone="America/New_York"
    expect(scheduleChoices("", zone)).toEqual([])
    expect(scheduleChoices("2024-03-10T02:30",zone)).toEqual([])
    expect(scheduleChoices("2024-11-03T01:30",zone)).toEqual(["2024-11-03T05:30:00.000Z","2024-11-03T06:30:00.000Z"])
  })
})
