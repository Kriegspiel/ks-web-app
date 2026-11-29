// Save each unresolved intention independently. A second tab can recover it
// after a browser restart, and can never erase a different tab's receipt.
const sending = new Map()

function actionPrefix(gameId, playerId) {
  return 'kriegspiel:game-action:' + JSON.stringify([playerId, gameId.toUpperCase()]) + ':'
}

function pendingActions(prefix) {
  return Object.keys(localStorage).filter(key => key.startsWith(prefix)).sort()
    .map(key => JSON.parse(localStorage.getItem(key))).filter(Boolean)
}

function deliver(prefix, gameId, action, post) {
  const key = prefix + action.id
  const existing = sending.get(key)
  if (existing) return existing

  const request = post('/api/game/' + encodeURIComponent(gameId) + '/' + action.command, action.body, {
    headers: { 'Idempotency-Key': action.id },
  }).then(response => {
    localStorage.removeItem(key)
    return response.data
  }).catch(error => {
    const status = error.response?.status
    const code = error.response?.data?.error?.code
    if (status >= 400 && status < 500 && ![401, 403, 408, 425, 429].includes(status) && code !== 'GAME_CHANGED') {
      localStorage.removeItem(key)
    }
    throw error
  }).finally(() => sending.delete(key))
  sending.set(key, request)
  return request
}

export async function sendGameAction(gameId, playerId, command, body, post) {
  const prefix = actionPrefix(gameId, playerId)
  const pending = pendingActions(prefix)
  if (pending.length) {
    // Concurrent tabs may have submitted independent intentions. All original
    // IDs remain recoverable, even if their responses arrive out of order.
    const replies = await Promise.all(pending.map(action => deliver(prefix, gameId, action, post)))
    const [previous] = pending
    if (pending.length === 1 && previous.command === command && previous.body?.uci === body?.uci) return replies[0]
    throw new Error('Your previous action was recovered. Check the position and try again.')
  }
  const action = { id: crypto.randomUUID(), command, body }
  localStorage.setItem(prefix + action.id, JSON.stringify(action))
  return deliver(prefix, gameId, action, post)
}

export async function recoverGameAction(gameId, playerId, post, onRecovered) {
  const prefix = actionPrefix(gameId, playerId)
  const pending = pendingActions(prefix).filter(action => !sending.has(prefix + action.id))
  await Promise.allSettled(pending.map(action => deliver(prefix, gameId, action, post).then(onRecovered)))
}
