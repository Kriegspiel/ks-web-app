import { useEffect, useRef, useState } from "react"
import { Link } from "react-router"
import { formatRuleVariant } from "../utils/rules"
import { spectatorRequest } from "../services/spectators"
import { userApi } from "../services/api"
import LobbyPlayerLink from "./LobbyPlayerLink"
import "./Spectators.css"

const modes = { off: "Off", approval: "Both approve", link: "Anyone with the link", public: "Public" }
const choices = Object.keys(modes)

function useSpectatorSettings(path) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(false)
  const [saving, setSaving] = useState(false)
  const current = useRef(null)
  useEffect(() => {
    const refresh = async () => {
      if (current.current) return
      const controller = new AbortController()
      current.current = controller
      try {
        const result = await spectatorRequest(path, undefined, controller.signal)
        if (!controller.signal.aborted) {
          setData(result)
          setError(false)
        }
      } catch {
        if (!controller.signal.aborted) setError(true)
      } finally {
        if (current.current === controller) current.current = null
      }
    }
    refresh()
    const timer = window.setInterval(refresh, 3000)
    return () => {
      window.clearInterval(timer)
      current.current?.abort()
      current.current = null
    }
  }, [path])

  async function update(payload) {
    current.current?.abort()
    const controller = new AbortController()
    current.current = controller
    setSaving(true)
    try {
      setData(await spectatorRequest(path, payload, controller.signal))
      setError(false)
    } catch {
      setError(true)
    } finally {
      current.current = null
      setSaving(false)
    }
  }
  return { data, error, saving, update }
}

export function PublicGames({ botUsernames, viewer }) {
  const { data, error } = useSpectatorSettings("public/live")
  const checked = useRef(new Set())
  const [unlistedBots, setUnlistedBots] = useState([])

  // The public feed gives names only. The challenge catalog can omit offline bots.
  useEffect(() => {
    if (!data || !botUsernames) return
    for (const { white, black } of data) {
      for (const name of [white, black]) {
        const key = name.toLowerCase()
        if (key === viewer?.username || botUsernames.has(key) || checked.current.has(key)) continue
        checked.current.add(key)
        userApi.getProfile(name).then(profile => {
          if (profile.role === "bot") setUnlistedBots(previous => [...previous, key])
        }).catch(() => {
          // A missing profile must not block watching or trigger a retry on every poll.
        })
      }
    }
  }, [data, botUsernames, viewer])

  const bots = new Set([...(botUsernames ?? []), ...unlistedBots])
  return (
    <div className="public-games">
      <h2>Public games</h2>
      {error ? <p>Unable to refresh public games.</p> : data?.length ? data.map(game => (
        <div key={game.game_code} className="spectator-row">
          <div>
            <LobbyPlayerLink username={game.white} botUsernames={bots} />
            {" vs "}
            <LobbyPlayerLink username={game.black} botUsernames={bots} />
            {" · "}{formatRuleVariant(game.rule_variant)}
          </div>
          <Link className="button-link button-link--primary" to={`/game/${game.game_code}/watch`}
            aria-label={`Watch ${game.white} vs ${game.black}`}>Watch</Link>
        </div>
      )) : <p>{data ? "No public games right now." : "Checking for games…"}</p>}
    </div>
  )
}

function Slider({ label, mode, disabled, update, color }) {
  const [dragged, setDragged] = useState(null)
  const selected = dragged ?? mode
  // A drag can cross several levels. Publish only the final choice.
  function select(event) {
    const choice = choices[event.target.value]
    if (dragged === null) update({ mode: choice })
    else setDragged(choice)
  }
  function release(event) {
    setDragged(null)
    const choice = choices[event.currentTarget.value]
    if (choice !== mode) update({ mode: choice })
  }
  return (
    <div className="spectator-slider" data-owner={update ? "you" : "opponent"}>
      <label>
        <strong>{label} <span className="slider-side">· {color === "white" ? "White" : "Black"}{!update && " · Read only"}</span></strong>
        <span>{modes[selected]}</span>
        <input aria-label={label} type="range" min="0" max="3" step="1" disabled={disabled}
          value={choices.indexOf(selected)} aria-valuetext={modes[selected]}
          onChange={select} onPointerDown={() => setDragged(mode)}
          onPointerUp={release} onPointerCancel={() => setDragged(null)} />
      </label>
      <div aria-hidden="true">{["Off", "Approval", "Link", "Public"].map((name, index) =>
        <span className={choices[index] === selected ? "chosen" : ""} key={name}>{name}</span>
      )}</div>
    </div>
  )
}

function CopyLink({ gameCode, token }) {
  const [copied, setCopied] = useState(null)
  const url = `${window.location.origin}/game/${gameCode}/watch#${token}`
  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }
  return (
    <div className="spectator-copy">
      <button type="button" onClick={copy}>Copy spectator link</button>
      {copied && <span role="status">Link copied</span>}
      {copied === false && <input aria-label="Spectator link" readOnly value={url} onFocus={e => e.target.select()} />}
    </div>
  )
}

export function SpectatorControls({ gameCode, color }) {
  const other = color === "white" ? "black" : "white"
  const { data, error, saving, update } = useSpectatorSettings(`${encodeURIComponent(gameCode)}/spectators`)
  const pending = data?.requests.filter(item => !item[color]).length
  return (
    <details className="spectator-controls">
      <summary>
        Spectators
        {data && <> · {modes[data.effective]} · {data.guests + data.registered.length} watching</>}
        {pending > 0 && <strong> · {pending} awaiting your approval</strong>}
        {error && <span> · Could not refresh access</span>}
      </summary>
      {data && <>
        <p>Every spectator can see both sides live. The more restrictive setting applies.</p>
        <div className="spectator-layout">
          <div className="spectator-sliders">
            <Slider label="You" color={color} mode={data[color]} disabled={saving} update={update} />
            <Slider label="Opponent" color={other} mode={data[other]} disabled />
          </div>
          <div className="spectator-viewers">
            <strong>Watching now</strong> · {data.registered.join(", ") || "No registered viewers"} · Guests {data.guests}
          </div>
        </div>
        {data.link && <CopyLink token={data.link} gameCode={gameCode} />}
        {data.requests.map(item => (
          <div className="spectator-row" key={item.request_id}>
            <div>
              <strong>{item.username}</strong> · {item[other] ? "Opponent approved" : "Waiting for opponent"}
            </div>
            {!item[color] && <button disabled={saving} type="button"
              onClick={() => update({ request_id: item.request_id, approve: true })}>Approve</button>}
            <button disabled={saving} type="button"
              onClick={() => update({ request_id: item.request_id, approve: false })}>
              {item[color] ? "Revoke" : "Decline"}
            </button>
          </div>
        ))}
      </>}
      {error && <p>Check your connection. We’ll retry automatically.</p>}
    </details>
  )
}
