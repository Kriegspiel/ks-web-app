import { useEffect, useRef, useState } from "react"

export function useObservedGame(game, status) {
  const active = useRef(null)
  useEffect(() => {
    if (status === "active") active.current = game
  }, [game, status])
  return active.current === game
}

export async function fetchAchievements(path, signal) {
  const response = await fetch("/api" + path, { signal })
  if (!response.ok) throw Error()
  return response.json()
}

// The game stream closes at completion. A pending archive can finish a little later.
export function useAchievements(path, poll = false) {
  const [response, setResponse] = useState({})
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    let timer
    let count = 0
    async function load() {
      try {
        const data = await fetchAchievements(path, controller.signal)
        if (data.status === "pending") throw Error()
        if (!controller.signal.aborted) setResponse({ path, data })
      } catch {
        if (controller.signal.aborted) return
        if (poll && count < 8) {
          timer = setTimeout(load, Math.min(4000, 400 * 2 ** count++))
        } else {
          setResponse({ path, failed: true })
        }
      }
    }
    load()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [path, poll, attempt])
  return {
    ...response.path === path && response,
    retry() {
      setResponse({})
      retry(attempt + 1)
    },
  }
}

export function rarity(count, population) {
  if (!count || !population) return "0%"
  const rate = 100 * count / population
  return rate < 0.01 ? "<0.01%" : rate.toFixed(2) + "%"
}
