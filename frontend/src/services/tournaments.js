import { useEffect, useState } from "react"

export async function tournamentRequest(path, { method = "GET", body, token = "", signal } = {}) {
  const response = await fetch("/api/" + path, {
    method, signal, cache: "no-store", body: JSON.stringify(body),
    headers: { "Content-Type": "application/json", "X-Tournament-Invitation": token },
  })
  const result = await response.json()
  if (!response.ok) {
    const message = typeof result.detail === "string" ? result.detail : "Check the tournament settings and try again."
    throw Object.assign(new Error(message), { status: response.status })
  }
  return result
}

export function useTournamentFeed(path, interval = 0) {
  const [data, setData] = useState(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const result = await tournamentRequest(path, { signal: controller.signal })
        setData(result)
        setFailed(false)
      } catch {
        setFailed(true)
      }
    }
    void load()
    const timer = interval && setInterval(load, interval)
    return () => {
      clearInterval(timer)
      controller.abort()
    }
  }, [path, interval])
  return { data, failed }
}

export function arenaEntry(code, id, action, token, signal) {
  return tournamentRequest("tournaments/" + code + "/entry", {
    method: "POST", token, signal, body: { tournament_id: id, action },
  })
}
