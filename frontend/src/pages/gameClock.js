function activeSide(clock) {
  const color = clock.active_color
  return color === "white" || color === "black" ? color : null
}

export function openingSide(state) {
  return state?.state === "active" && Number.isFinite(state.clock?.opening_remaining)
    ? activeSide(state.clock)
    : null
}

export function projectClock(clock, { gameState = "active", syncedAtMs, nowMs } = {}) {
  if (!clock || typeof clock !== "object") {
    return null
  }

  const side = activeSide(clock)
  const projected = {
    white_remaining: Number(clock.white_remaining),
    black_remaining: Number(clock.black_remaining),
    active_color: side,
  }
  if (Number.isFinite(clock.opening_remaining)) projected.opening_remaining = clock.opening_remaining
  if (gameState === "active" && side && Number.isFinite(syncedAtMs) && Number.isFinite(nowMs)) {
    const elapsed = Math.max(0, (nowMs - syncedAtMs) / 1000)
    for (const key of [side + "_remaining", "opening_remaining"]) {
      if (Number.isFinite(projected[key])) projected[key] = Math.max(0, projected[key] - elapsed)
    }
  }
  return projected
}

export function reconcileClockSnapshot(previousState, nextState, { previousSyncedAtMs, nextSyncedAtMs } = {}) {
  const nextClock = nextState?.clock
  if (!nextClock || typeof nextClock !== "object") {
    return nextClock ?? null
  }

  const previousClock = previousState?.clock
  const nextActiveColor = activeSide(nextClock)

  const sameActiveStretch =
    previousState?.state === "active" &&
    nextState?.state === "active" &&
    previousState?.move_number === nextState?.move_number &&
    previousState?.turn === nextState?.turn &&
    previousClock?.active_color === nextActiveColor &&
    nextActiveColor

  if (!sameActiveStretch || nextClock.recovered_at !== previousClock.recovered_at) {
    return nextClock
  }

  const projected = projectClock(previousClock, { syncedAtMs: previousSyncedAtMs, nowMs: nextSyncedAtMs })
  const key = nextActiveColor + "_remaining"
  return { ...nextClock, [key]: Math.min(nextClock[key], projected[key]) }
}

export function formatClock(seconds) {
  if (typeof seconds !== "number" || Number.isNaN(seconds)) {
    return "--:--"
  }

  const safeSeconds = Math.max(0, Math.floor(seconds))
  const minutes = Math.floor(safeSeconds / 60)
  const remain = safeSeconds % 60
  return `${minutes}:${String(remain).padStart(2, "0")}`
}
