import { useEffect, useState } from "react"
import { getGamePublicStatus, getGameReview } from "../services/api"

// The watch service also says "ended" for an unknown code. Only the archive
// can confirm completion. Signed-out viewers may check just the public state.
export function useGameReview(code, anonymous = false, prepared) {
  const [response, setResponse] = useState({})
  useEffect(() => {
    if (prepared) return
    let active = true
    async function load() {
      try {
        const data = await (anonymous ? getGamePublicStatus(code) : getGameReview(code))
        if (!active) return
        if (anonymous) setResponse({ state: data.state })
        else if (Array.isArray(data?.transcript?.moves)) setResponse({ review: data, state: data.game?.state })
        else setResponse({ error: "Replay transcript is unavailable." })
      } catch (error) {
        if (active) setResponse({ error: error?.message ?? "Unable to load review page right now." })
      }
    }
    load()
    return () => { active = false }
  }, [code, anonymous, prepared])
  return prepared ?? response
}
