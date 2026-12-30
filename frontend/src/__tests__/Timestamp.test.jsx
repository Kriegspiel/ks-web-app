import { afterEach, expect, it } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import Timestamp from "../components/Timestamp"

afterEach(cleanup)

it("shows UTC above the viewer's city and exposes the full zone by hover, keyboard and tap", () => {
  render(<Timestamp value="2026-12-30T05:49:07Z" zone="America/Los_Angeles" />)
  const stamp = screen.getByText("2026-12-30 05:49:07 UTC")
  expect(stamp).toHaveAttribute("datetime", "2026-12-30T05:49:07.000Z")
  expect(stamp.lastElementChild).toHaveTextContent("2026-12-29 21:49:07 Los Angeles")
  expect(stamp).not.toHaveTextContent("America/")
  fireEvent.pointerEnter(stamp)
  fireEvent.pointerLeave(stamp)
  expect(screen.queryByRole("tooltip")).toBeNull()
  for (const show of [fireEvent.pointerEnter, fireEvent.focus, fireEvent.click]) {
    show(stamp)
    expect(screen.getByRole("tooltip")).toHaveTextContent("America/Los_Angeles (UTC−08:00)")
    expect(stamp).toHaveAccessibleDescription("America/Los_Angeles (UTC−08:00)")
    fireEvent.keyDown(stamp, { key: "Escape" })
    expect(screen.queryByRole("tooltip")).toBeNull()
  }
})

it("shows only the UTC day and explains it on hover, focus and tap", () => {
  render(<>
    <Timestamp value="2026-06-20T17:46:05-07:00" dateOnly zone="America/Los_Angeles" />
    <Timestamp value="invalid" dateOnly />
  </>)
  const stamp = screen.getByText("2026-06-21")
  stamp.getBoundingClientRect = () => ({ left: 240, top: 100, bottom: 118 })
  expect(stamp).toHaveAttribute("datetime", "2026-06-21")
  expect(stamp).toHaveTextContent(/^2026-06-21$/)
  expect(screen.getByText("—")).toBeInTheDocument()
  for (const show of [fireEvent.pointerEnter, fireEvent.focus, fireEvent.click]) {
    show(stamp)
    expect(screen.getByRole("tooltip")).toHaveTextContent(/^UTC$/)
    expect(screen.getByRole("tooltip")).toHaveStyle({ left: "184px", top: "94px" })
    expect(stamp).toHaveAccessibleDescription("UTC")
    fireEvent.keyDown(stamp, { key: "Escape" })
    expect(screen.queryByRole("tooltip")).toBeNull()
  }
})

it("preserves dates, keeps UTC when the zone is unknown and handles bad or missing data", () => {
  render(<>
    <Timestamp value="2026-04-05" zone="America/Los_Angeles" />
    <Timestamp value="2026-04-05T00:03:12Z" zone="" />
    <p><Timestamp value="invalid" /></p>
    <p><Timestamp fallback="Unknown" /></p>
  </>)
  expect(screen.getByText("2026-04-05")).toHaveAttribute("datetime", "2026-04-05")
  expect(screen.getByText("2026-04-05 00:03:12 UTC")).not.toHaveAttribute("tabindex")
  expect(screen.getByText("—")).toBeInTheDocument()
  expect(screen.getByText("Unknown")).toBeInTheDocument()
})
