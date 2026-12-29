import axios from "axios"
import { recoverGameAction, sendGameAction } from "./gameActions"

const api = axios.create({
  baseURL: "",
  withCredentials: true,
  headers: { "Content-Type": "application/json" },
})

function extractMessage(error, fallback) {
  const detail = error?.response?.data?.detail
  const validationMessages = Array.isArray(detail)
    ? detail
      .map((item) => {
        if (!item || typeof item !== "object") return ""
        const rawMessage = typeof item.msg === "string" ? item.msg.replace(/^Value error,\s*/, "") : ""
        const loc = Array.isArray(item.loc) ? item.loc : []
        const field = typeof loc.at(-1) === "string" ? loc.at(-1) : ""
        if (!rawMessage) return ""
        return field ? `${field}: ${rawMessage}` : rawMessage
      })
      .filter(Boolean)
    : []
  if (validationMessages.length > 0) return validationMessages.join(" ")
  const responseMessage = error?.response?.data?.error?.message
    ?? (typeof detail === "string" ? detail : detail?.message)
  if (typeof responseMessage === "string" && responseMessage.trim().length > 0) return responseMessage
  const requestMessage = error?.message
  if (typeof requestMessage === "string" && requestMessage.trim().length > 0) return requestMessage
  return fallback
}

function normalizeError(error, fallback) {
  return {
    status: error?.response?.status,
    code: error?.response?.data?.error?.code ?? error?.response?.data?.detail?.code,
    message: extractMessage(error, fallback),
  }
}

export async function register(payload) {
  try {
    const response = await api.post('/api/auth/register', payload)
    return response.data
  } catch (error) {
    throw normalizeError(error, 'Unable to register right now.')
  }
}
export async function login(payload) {
  try {
    const response = await api.post('/api/auth/login', payload)
    return response.data
  } catch (error) {
    throw normalizeError(error, 'Unable to log in right now.')
  }
}
export async function playAsGuest() {
  try {
    const response = await api.post('/api/auth/guest')
    return response.data
  } catch (error) {
    throw normalizeError(error, 'Unable to start guest session right now.')
  }
}
export async function convertGuest(payload) {
  try {
    const response = await api.post('/api/auth/guest/convert', payload)
    return response.data
  } catch (error) {
    throw normalizeError(error, 'Unable to convert guest account right now.')
  }
}
export async function logout() {
  try {
    await api.post('/api/auth/logout')
  } catch (error) {
    throw normalizeError(error, 'Unable to log out right now.')
  }
}
export async function me() {
  try {
    const response = await api.get('/api/auth/me')
    return response.data
  } catch (error) {
    throw normalizeError(error, 'Unable to load auth state.')
  }
}
export async function recordCampaignVisit(payload) {
  try {
    const response = await api.post('/api/analytics/visit', payload)
    return response.data
  } catch (error) {
    throw normalizeError(error, 'Unable to record campaign visit.')
  }
}
export async function getBots(options = {}) {
  try {
    const profileUsername = typeof options?.profileUsername === "string" ? options.profileUsername.trim() : ""
    const response = profileUsername
      ? await api.get('/api/bots', { params: { profile_username: profileUsername } })
      : await api.get('/api/bots')
    return response.data
  } catch (error) {
    throw normalizeError(error, 'Unable to load bots right now.')
  }
}
// BOT_BUSY means no seat was committed. Never resubmit an ambiguous mutation.
async function waitForSlot(send) {
  const from = window.location.href
  let retryId
  for (;;) {
    try {
      return await send(retryId)
    } catch (error) {
      if (error?.response?.data?.error?.code !== "BOT_BUSY") throw error
      retryId = error.response.data.error.details?.game_id
      await new Promise(resolve => setTimeout(resolve, 2000))
      if (window.location.href !== from) throw error
    }
  }
}

export async function createGame(payload) { try { const response = await waitForSlot(() => api.post('/api/game/create', payload)); return response.data } catch (error) { throw normalizeError(error, 'Unable to create game right now.') } }
export async function joinGame(gameCode) { try { const response = await waitForSlot((retryId = gameCode) => api.post(`/api/game/join/${encodeURIComponent(retryId)}`)); return response.data } catch (error) { throw normalizeError(error, 'Unable to join that game right now.') } }
export async function getOpenGames() { try { const response = await api.get('/api/game/open'); return response.data } catch (error) { throw normalizeError(error, 'Unable to load open games right now.') } }
export async function getLobbyStats() { try { const response = await api.get('/api/game/stats'); return response.data } catch (error) { throw normalizeError(error, 'Unable to load lobby stats right now.') } }
export async function getMyActiveGames() { try { const response = await api.get('/api/game/mine/active'); return response.data } catch (error) { throw normalizeError(error, 'Unable to load your games right now.') } }
export async function getMyArchivedGames() { try { const response = await api.get('/api/game/mine/archived'); return response.data } catch (error) { throw normalizeError(error, 'Unable to load your games right now.') } }
export async function getGame(gameId) { try { const response = await api.get(`/api/game/${encodeURIComponent(gameId)}`); return response.data } catch (error) { throw normalizeError(error, 'Unable to load game details right now.') } }
export async function getGameTranscript(gameId) { try { const response = await api.get(`/api/game/${encodeURIComponent(gameId)}/moves`); return response.data } catch (error) { throw normalizeError(error, 'Unable to load game transcript right now.') } }
export async function getGameReview(gameId) { try { const response = await api.get(`/api/game/${encodeURIComponent(gameId)}/review`); return response.data } catch (error) { throw normalizeError(error, 'Unable to load game review right now.') } }
async function tutorRequest(method, path, payload) { try { const response = await api[method](`/api/tutor${path}`, payload); return response.data } catch (error) { throw normalizeError(error, 'Unable to complete this coaching action. Your session is saved.') } }
export function getTutorWorkspace() { return tutorRequest('get', '/workspace') }
export function getTutorGames(offset) { return tutorRequest('get', `/games?offset=${encodeURIComponent(offset)}`) }
export function getTutorAttempt(code, attempt) { return tutorRequest('get', `/games/${encodeURIComponent(code)}/attempts/${encodeURIComponent(attempt)}`) }
export function createTutorSession(payload) { return tutorRequest('post', '/sessions', payload) }
export function getTutorSession(id) { return tutorRequest('get', `/sessions/${encodeURIComponent(id)}`) }
export function renameTutorSession(id, payload) { return tutorRequest('patch', `/sessions/${encodeURIComponent(id)}`, payload) }
export function sendTutorMessage(id, payload) { return tutorRequest('post', `/sessions/${encodeURIComponent(id)}/messages`, payload) }
export function stopTutorSession(id) { return tutorRequest('post', `/sessions/${encodeURIComponent(id)}/stop`) }
export function getTutorExercise(id) { return tutorRequest('get', `/exercises/${encodeURIComponent(id)}`) }
export function getTutorHistory(id, start) { return tutorRequest('get', `/exercises/${encodeURIComponent(id)}/history?start=${encodeURIComponent(start)}`) }
export function actTutorExercise(id, payload) { return tutorRequest('post', `/exercises/${encodeURIComponent(id)}/actions`, payload) }
export function removeTutorMemory(payload) { return tutorRequest('post', '/memory/remove', payload) }
export async function getGamePublicStatus(gameId) { try { const response = await api.get(`/api/game/${encodeURIComponent(gameId)}/public-status`); return response.data } catch (error) { throw normalizeError(error, 'Unable to load game status right now.') } }
export async function getGameState(gameId) {
  try {
    const response = await api.get(`/api/game/${encodeURIComponent(gameId)}/state`)
    return response.data
  } catch (error) {
    throw normalizeError(error, 'Unable to load game state right now.')
  }
}
export function recoverPendingGameActions(gameId, playerId, onRecovered) {
  return recoverGameAction(gameId, playerId, api.post, onRecovered)
}
export function gameEventsUrl(gameId) { return `/api/game/${encodeURIComponent(gameId)}/events` }
export function createGameEventsSource(gameId) {
  if (typeof window === "undefined" || typeof window.EventSource !== "function") {
    return null
  }
  return new window.EventSource(gameEventsUrl(gameId), { withCredentials: true })
}
export async function deleteWaitingGame(gameId) { try { await api.delete(`/api/game/${encodeURIComponent(gameId)}`) } catch (error) { throw normalizeError(error, 'Unable to close this waiting game right now.') } }
export async function submitMove(gameId, uci, playerId) {
  try {
    return await sendGameAction(gameId, playerId, "move", { uci }, api.post)
  } catch (error) {
    throw normalizeError(error, "Unable to submit move right now.")
  }
}
export async function askAny(gameId, playerId) {
  try {
    return await sendGameAction(gameId, playerId, "ask-any", undefined, api.post)
  } catch (error) {
    throw normalizeError(error, "Unable to ask any-captures right now.")
  }
}
export async function resignGame(gameId, playerId) {
  try {
    return await sendGameAction(gameId, playerId, "resign", undefined, api.post)
  } catch (error) {
    throw normalizeError(error, "Unable to resign this game right now.")
  }
}
export const userApi = {
  async getProfile(username) { const response = await api.get(`/api/user/${encodeURIComponent(username)}`); return response.data },
  async getGameHistory(username, page = 1, perPage = 20, options = {}) {
    const params = { page, per_page: perPage }
    if (typeof options.includeFilterOptions === "boolean") {
      params.include_filter_options = options.includeFilterOptions
    }
    if (options.sort === null) {
      params.sort = "none"
    } else if (options.sort?.key) {
      params.sort = options.sort.key
      if (options.sort.direction) {
        params.dir = options.sort.direction
      }
    }
    Object.entries(options.filters ?? {}).forEach(([key, values]) => {
      if (Array.isArray(values) && values.length > 0) {
        params[key] = values.join(",")
      }
    })
    const response = await api.get(`/api/user/${encodeURIComponent(username)}/games`, { params })
    return response.data
  },
  async getGameHistoryFilterOptions(username) {
    const response = await api.get(`/api/user/${encodeURIComponent(username)}/games/filter-options`)
    return response.data
  },
  async getRatingHistory(username, track = "overall", limit = 100) { const response = await api.get(`/api/user/${encodeURIComponent(username)}/rating-history`, { params: { track, limit } }); return response.data },
  async getLeaderboard(page = 1, perPage = 20, options = {}) {
    const params = { page, per_page: perPage }
    if (typeof options.includeFilterOptions === "boolean") {
      params.include_filter_options = options.includeFilterOptions
    }
    if (options.sort === null) {
      params.sort = "none"
    } else if (options.sort?.key) {
      params.sort = options.sort.key
      if (options.sort.direction) {
        params.dir = options.sort.direction
      }
    }
    Object.entries(options.filters ?? {}).forEach(([key, values]) => {
      if (Array.isArray(values) && values.length > 0) {
        params[key] = values.join(",")
      }
    })
    const response = await api.get('/api/leaderboard', { params })
    return response.data
  },
  async getLeaderboardFilterOptions() {
    const response = await api.get('/api/leaderboard/filter-options')
    return response.data
  },
  async updateSettings(payload) { const response = await api.patch('/api/user/settings', payload); return response.data },
}
export const billingApi = {
  async getSubscription() {
    try {
      const response = await api.get("/api/billing/subscription")
      return response.data
    } catch (error) {
      throw normalizeError(error, "Unable to load billing details right now.")
    }
  },
  async createCheckoutSession(payload) {
    try {
      const response = await api.post("/api/billing/checkout-session", payload)
      return response.data
    } catch (error) {
      throw normalizeError(error, "Unable to start checkout right now.")
    }
  },
  async createSubscriptionChangeSession(payload) {
    try {
      const response = await api.post("/api/billing/subscription-change-session", payload)
      return response.data
    } catch (error) {
      throw normalizeError(error, "Unable to review that subscription change right now.")
    }
  },
  async createPortalSession() {
    try {
      const response = await api.post("/api/billing/portal-session")
      return response.data
    } catch (error) {
      throw normalizeError(error, "Unable to open billing management right now.")
    }
  },
}
export const techApi = {
  async getBotsReport(days = 10) { const response = await api.get("/api/tech/bots-report", { params: { days } }); return response.data },
  async getBotMatrixReport(period = "lifetime", outcomes = []) {
    const params = { period }
    if (Array.isArray(outcomes) && outcomes.length > 0) {
      params.outcomes = outcomes.join(",")
    }
    const response = await api.get("/api/tech/bot-matrix-report", { params })
    return response.data
  },
  async getGuestsReport() { const response = await api.get("/api/tech/guests-report"); return response.data },
  async getUsersReport() { const response = await api.get("/api/tech/users-report"); return response.data },
  async getAcquisitionReport(days = 30) { const response = await api.get("/api/tech/acquisition-report", { params: { days } }); return response.data },
}
export default api
