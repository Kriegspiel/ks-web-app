// Keep an unresolved request in the player's tab across reloads. Its original
// UUID and command travel together, even if the turn has since advanced.
const sending = new Map()

function storageKey(gameId, playerId) {
  return 'kriegspiel:game-action:' + JSON.stringify([playerId, gameId])
}

function deliver(key, gameId, action, post) {
  const existing = sending.get(key)
  if (existing) return existing

  const request = post('/api/game/' + encodeURIComponent(gameId) + '/' + action.command, action.body, {
    headers: { 'Idempotency-Key': action.id },
  }).then(response => {
    sessionStorage.removeItem(key)
    return response.data
  }).catch(error => {
    const status = error.response?.status
    const code = error.response?.data?.error?.code
    if (status >= 400 && status < 500 && ![401, 403, 408, 425, 429].includes(status) && code !== 'GAME_CHANGED') {
      sessionStorage.removeItem(key)
    }
    throw error
  }).finally(() => sending.delete(key))
  sending.set(key, request)
  return request
}

export async function sendGameAction(gameId, playerId, command, body, post) {
  const key = storageKey(gameId, playerId)
  const previous = JSON.parse(sessionStorage.getItem(key))
  if (previous) {
    const reply = await deliver(key, gameId, previous, post)
    if (previous.command === command && previous.body?.uci === body?.uci) return reply
    // A different outstanding intention may have changed the board.
    throw new Error('Your previous action was recovered. Check the position and try again.')
  }
  const action = { id: crypto.randomUUID(), command, body }
  sessionStorage.setItem(key, JSON.stringify(action))
  return deliver(key, gameId, action, post)
}

export async function recoverGameAction(gameId, playerId, post) {
  const key = storageKey(gameId, playerId)
  if (sending.has(key)) return
  const pending = JSON.parse(sessionStorage.getItem(key))
  if (pending) await deliver(key, gameId, pending, post)
}
