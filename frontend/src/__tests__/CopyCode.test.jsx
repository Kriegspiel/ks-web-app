import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import CopyCode from "../components/CopyCode"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it("copies the same normalized value on repeat clicks, without triggering row actions or submitting a form", async () => {
  vi.useFakeTimers()
  const writeText = vi.fn()
  const rowClick = vi.fn()
  vi.stubGlobal("navigator", { clipboard: { writeText } })
  render(<form onClick={rowClick}><CopyCode code=" fbc6qe " kind="tournament" /></form>)
  const copy = screen.getByRole("button", { name: "Copy tournament code FBC6QE" })
  expect(copy).toHaveAttribute("type", "button")
  expect(copy).toHaveTextContent("FBC6QE")
  await act(async () => fireEvent.click(copy))
  await act(() => vi.advanceTimersByTimeAsync(1500))
  await act(async () => fireEvent.click(copy))
  await act(() => vi.advanceTimersByTimeAsync(1500))
  expect(screen.getByRole("status")).toHaveTextContent("Copied")
  expect(writeText.mock.calls).toEqual([["FBC6QE"], ["FBC6QE"]])
  expect(rowClick).not.toHaveBeenCalled()
  await act(() => vi.advanceTimersByTimeAsync(500))
  expect(screen.queryByRole("status")).toBeNull()
})

it("reports a missing clipboard without navigating and clears stale feedback for a new code", async () => {
  vi.stubGlobal("navigator", {})
  const view = render(<CopyCode code="ABC234" />)
  fireEvent.click(screen.getByRole("button"))
  expect(await screen.findByRole("alert")).toHaveTextContent("Failed")
  view.rerender(<CopyCode code="DEF567" />)
  expect(screen.queryByRole("alert")).toBeNull()
  expect(screen.getByRole("button")).toHaveAccessibleName("Copy game code DEF567")
})

it("never offers an empty copy action when the code is missing", () => {
  const view = render(<CopyCode />)
  expect(screen.queryByRole("button")).toBeNull()
  view.rerender(<CopyCode code="   " />)
  expect(screen.queryByRole("button")).toBeNull()
})
