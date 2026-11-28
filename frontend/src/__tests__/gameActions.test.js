import { beforeEach, describe, expect, it, vi } from "vitest"
import { recoverGameAction, sendGameAction } from "../services/gameActions"

describe("recovering a game command", () => {
  beforeEach(() => sessionStorage.clear())

  it("recovers a lost reply on reload with the original key and payload for the same player", async () => {
    const post = vi.fn().mockRejectedValueOnce(new Error("lost reply")).mockResolvedValue({ data: { move_done: false } })
    const move = { uci: "a4a5" }
    await expect(sendGameAction("ABC", "w", "move", move, post)).rejects.toThrow("lost reply")
    vi.resetModules()
    const fresh = await import("../services/gameActions")
    await fresh.recoverGameAction("ABC", "b", post)
    await fresh.recoverGameAction("DEF", "w", post)
    expect(post).toHaveBeenCalledTimes(1)
    await fresh.recoverGameAction("ABC", "w", post)
    expect(post.mock.calls[1]).toEqual(post.mock.calls[0])
    await fresh.recoverGameAction("ABC", "w", post)
    expect(post).toHaveBeenCalledTimes(2)
    await fresh.sendGameAction("ABC", "w", "move", move, post)
    expect(post.mock.calls[2][2]).not.toEqual(post.mock.calls[0][2])
  })

  it("coalesces concurrent retries and leaves another intention for the refreshed turn", async () => {
    let reply
    const post = vi.fn(() => new Promise(resolve => { reply = resolve }))
    const first = sendGameAction("A", "w", "ask-any", undefined, post)
    const second = sendGameAction("A", "w", "ask-any", undefined, post)
    const other = sendGameAction("A", "w", "resign", undefined, post)
    await recoverGameAction("A", "w", post)
    expect(post).toHaveBeenCalledTimes(1)
    reply({ data: { has_any: true } })
    expect(await first).toEqual(await second)
    await expect(other).rejects.toThrow("previous action was recovered")
  })

  it.each([
    [400, "NOT_YOUR_TURN", false], [409, "GAME_CHANGED", true], [401, "", true], [403, "", true], [408, "", true], [503, "", true],
  ])("handles a %i response with %s", async (status, code, retry) => {
    const post = vi.fn().mockRejectedValueOnce({ response: { status, data: { error: { code } } } })
      .mockResolvedValue({ data: {} })
    await expect(sendGameAction("A", "w", "move", { uci: "g1f3" }, post)).rejects.toBeDefined()
    await recoverGameAction("A", "w", post)
    expect(post).toHaveBeenCalledTimes(retry ? 2 : 1)
  })
})
