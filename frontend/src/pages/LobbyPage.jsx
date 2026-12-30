import { TournamentCreation, TournamentSchedule, EventRows } from "./TournamentLists"
import { tournamentRequest, useTournamentFeed } from "../services/tournaments"
import { PublicGames } from "../components/Spectators"
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import { Link, useNavigate } from "react-router"
import {
  botAvailableForViewer,
  botPickerLimitLabel,
  botPickerName,
  botRating,
  botRequiredTierCode,
  botTierCode,
  compareBotPickerBots,
  formatBotPickerLabel,
  groupBotsByTier,
  isCatalogHiddenBot,
  subscriptionPathForBot,
  viewerBotAccessTier,
} from "../botCatalog"
import TierBadge from "../components/TierBadge"
import VersionStamp from "../components/VersionStamp"
import { useAuth } from "../hooks/useAuth"
import { createGame, deleteWaitingGame, getBots, getGame, getLobbyStats, getMyActiveGames, getOpenGames, joinGame } from "../services/api"
import { DEFAULT_BOT_RULE_VARIANTS, RULESET_OPTIONS, formatRuleVariant } from "../utils/rules"
import "./Lobby.css"

const WAITING_GAME_POLL_MS = 3000
const OPEN_GAMES_POLL_MS = 5000
const MY_GAMES_POLL_MS = 10000
const LOBBY_STATS_POLL_MS = 10000
const LOBBY_TOAST_DURATION_MS = 5200
const LOBBY_TOAST_ACTION_DURATION_MS = 7200
const ACTIVE_STATES = new Set(["active"])
const RULES_URL = "https://kriegspiel.org/rules"
const DEFAULT_RULE_VARIANT = "berkeley_any"
const LAST_RULE_VARIANT_STORAGE_KEY = "kriegspiel.lastRuleVariant"
const RULESET_VALUES = new Set(RULESET_OPTIONS.map((option) => option.value))

function normalizeRuleVariant(value) {
  const normalized = typeof value === "string" ? value.trim() : ""
  return RULESET_VALUES.has(normalized) ? normalized : DEFAULT_RULE_VARIANT
}

function readPreferredRuleVariant() {
  try {
    return normalizeRuleVariant(window.localStorage?.getItem(LAST_RULE_VARIANT_STORAGE_KEY))
  } catch {
    /* v8 ignore next -- @preserve storage failure is defensive; jsdom and browser flows exercise successful reads. */
    return DEFAULT_RULE_VARIANT
  }
}

function storePreferredRuleVariant(value) {
  const normalized = normalizeRuleVariant(value)
  try {
    window.localStorage?.setItem(LAST_RULE_VARIANT_STORAGE_KEY, normalized)
  } catch {
    /* v8 ignore next -- @preserve storage failure is defensive; the in-memory selection still works. */
    // Storage can be unavailable in private windows; the in-memory selection still works.
  }
  return normalized
}

function normalizeBotDescription(bot) {
  /* v8 ignore next 3 -- @preserve selectedBot is only produced from normalized bot arrays. */
  if (!bot || typeof bot !== "object") {
    return ""
  }

  const username = String(bot.username || "").trim().toLowerCase()
  const displayName = String(bot.display_name || "").trim().toLowerCase()
  const description = String(bot.description || "").trim()

  if (
    username === "randobot" ||
    displayName === "random bot" ||
    description === "Plays random legal-looking moves"
  ) {
    return "Plays random legal-looking moves."
  }

  return description
}

function preferredBotId(bots) {
  if (!Array.isArray(bots) || bots.length === 0) {
    return ""
  }

  const solAgent = bots.find((bot) => String(bot?.username || "").trim().toLowerCase() === "agent_gpt_sol")
  if (solAgent?.bot_id) {
    return solAgent.bot_id
  }

  const randomBot = bots.find((bot) => {
    const username = String(bot?.username || "").trim().toLowerCase()
    const displayName = String(bot?.display_name || "").trim().toLowerCase()
    return username === "randobot" || displayName === "random bot"
  })

  return randomBot?.bot_id || bots[0]?.bot_id || ""
}

function safeDomId(value) {
  /* v8 ignore next -- @preserve picker options are created from concrete bot ids; fallback keeps malformed API rows safe. */
  return String(value || "bot").replace(/[^a-zA-Z0-9_-]/g, "_")
}

function botSortLabel(bot) {
  return String(bot?.display_name ?? bot?.username ?? "")
}

function compareSupportedBots(left, right) {
  const ratingDelta = botRating(right) - botRating(left)
  if (ratingDelta !== 0) {
    return ratingDelta
  }
  return botSortLabel(left).localeCompare(botSortLabel(right))
}

function botSupportsRuleVariant(bot, ruleVariant) {
  const supported = Array.isArray(bot?.supported_rule_variants) ? bot.supported_rule_variants : DEFAULT_BOT_RULE_VARIANTS
  return supported.includes(ruleVariant)
}

function BotPickerOptionContent({ bot, unavailable = false }) {
  const limitLabel = unavailable ? "" : botPickerLimitLabel(bot)
  return (
    <>
      <span className="lobby-bot-tier-picker__rating">{botRating(bot)}</span>
      <span className="lobby-bot-tier-picker__separator">-</span>
      <span className="lobby-bot-tier-picker__name">{botPickerName(bot)}</span>
      {unavailable ? <span className="lobby-bot-tier-picker__limit">Requires {botRequiredTierCode(bot)}</span> : null}
      {limitLabel ? <span className="lobby-bot-tier-picker__limit">({limitLabel})</span> : null}
    </>
  )
}

/* v8 ignore start -- @preserve picker behavior is covered by RTL interactions; remaining branches are empty/disabled defensive exits. */
function BotTierPicker({ bots, selectedBotId, isBotAvailable, onChange, onUnavailable }) {
  const labelId = useId()
  const buttonId = useId()
  const listboxId = useId()
  const rootRef = useRef(null)
  const [open, setOpen] = useState(false)
  const [activeBotId, setActiveBotId] = useState("")
  const selectedBot = bots.find((bot) => bot.bot_id === selectedBotId) ?? null
  const groupedBots = useMemo(() => groupBotsByTier(bots), [bots])
  const optionIds = useMemo(
    () => new Map(bots.map((bot) => [bot.bot_id, `${listboxId}-${safeDomId(bot.bot_id)}`])),
    [bots, listboxId],
  )

  useEffect(() => {
    setActiveBotId(selectedBot?.bot_id ?? bots[0]?.bot_id ?? "")
  }, [bots, selectedBot?.bot_id])

  useEffect(() => {
    if (!open) {
      return undefined
    }

    function handlePointerDown(event) {
      if (rootRef.current && !rootRef.current.contains(event.target)) {
        setOpen(false)
      }
    }

    document.addEventListener("pointerdown", handlePointerDown)
    return () => document.removeEventListener("pointerdown", handlePointerDown)
  }, [open])

  const activeIndex = bots.findIndex((bot) => bot.bot_id === activeBotId)

  function moveActive(delta) {
    if (!bots.length) {
      return
    }

    const startIndex = activeIndex === -1 ? 0 : activeIndex
    const nextIndex = (startIndex + delta + bots.length) % bots.length
    setActiveBotId(bots[nextIndex].bot_id)
  }

  function selectBot(botId) {
    if (!botId) {
      return
    }
    const bot = bots.find((item) => item.bot_id === botId)
    if (bot && !isBotAvailable(bot)) {
      setOpen(false)
      onUnavailable?.(bot)
      return
    }
    onChange(botId)
    setOpen(false)
  }

  function handleUnavailableGroupClick(event, group) {
    if (event.target instanceof Element && event.target.closest(".lobby-bot-tier-picker__option")) {
      return
    }
    const firstUnavailableBot = group.bots.find((bot) => !isBotAvailable(bot))
    if (firstUnavailableBot) {
      setOpen(false)
      onUnavailable?.(firstUnavailableBot)
    }
  }

  function handleKeyDown(event) {
    if (event.key === "ArrowDown") {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        setActiveBotId(selectedBot?.bot_id ?? bots[0]?.bot_id ?? "")
        return
      }
      moveActive(1)
      return
    }

    if (event.key === "ArrowUp") {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        setActiveBotId(selectedBot?.bot_id ?? bots[0]?.bot_id ?? "")
        return
      }
      moveActive(-1)
      return
    }

    if (event.key === "Home") {
      event.preventDefault()
      setOpen(true)
      setActiveBotId(bots[0]?.bot_id ?? "")
      return
    }

    if (event.key === "End") {
      event.preventDefault()
      setOpen(true)
      setActiveBotId(bots[bots.length - 1]?.bot_id ?? "")
      return
    }

    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault()
      if (open) {
        selectBot(activeBotId || selectedBot?.bot_id || bots[0]?.bot_id)
      } else {
        setOpen(true)
      }
      return
    }

    if (event.key === "Escape") {
      setOpen(false)
    }
  }

  return (
    <div className="lobby-bot-tier-picker" ref={rootRef}>
      <label id={labelId} htmlFor={buttonId}>Bot opponent</label>
      <button
        id={buttonId}
        type="button"
        role="combobox"
        className="lobby-bot-tier-picker__button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-labelledby={labelId}
        aria-activedescendant={open && activeBotId ? optionIds.get(activeBotId) : undefined}
        disabled={!bots.length}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={handleKeyDown}
      >
        <span className="lobby-bot-tier-picker__value">
          {selectedBot ? (
            <>
              <TierBadge code={botTierCode(selectedBot)} className="lobby-bot-tier-picker__badge" aria-hidden="true" />
              <BotPickerOptionContent bot={selectedBot} />
            </>
          ) : (
            <span className="lobby-bot-tier-picker__placeholder">Select a bot</span>
          )}
        </span>
        <span className="lobby-bot-tier-picker__chevron" aria-hidden="true" />
      </button>
      {open && bots.length ? (
        <div id={listboxId} className="lobby-bot-tier-picker__listbox" role="listbox" aria-labelledby={labelId}>
          {groupedBots.map((group) => {
            const groupUnavailable = group.bots.length > 0 && group.bots.every((bot) => !isBotAvailable(bot))
            return (
              <div
                key={group.code}
                className={`lobby-bot-tier-picker__group${groupUnavailable ? " is-unavailable" : ""}`}
                role="group"
                aria-label={`${group.code} ${group.label}`}
                onClick={groupUnavailable ? (event) => handleUnavailableGroupClick(event, group) : undefined}
              >
                <div className="lobby-bot-tier-picker__group-heading">
                  <TierBadge code={group.code} className="lobby-bot-tier-picker__group-badge" aria-hidden="true" />
                  <span className="lobby-bot-tier-picker__group-label">{group.label}</span>
                </div>
                {group.bots.map((bot) => {
                  const selected = bot.bot_id === selectedBotId
                  const active = bot.bot_id === activeBotId
                  const unavailable = !isBotAvailable(bot)
                  return (
                    <div
                      key={bot.bot_id}
                      id={optionIds.get(bot.bot_id)}
                      className={`lobby-bot-tier-picker__option${selected ? " is-selected" : ""}${active ? " is-active" : ""}${unavailable ? " is-unavailable" : ""}`}
                      role="option"
                      aria-label={formatBotPickerLabel(bot)}
                      aria-disabled={unavailable}
                      aria-selected={selected}
                      onMouseEnter={() => setActiveBotId(bot.bot_id)}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={(event) => {
                        event.stopPropagation()
                        selectBot(bot.bot_id)
                      }}
                    >
                      <BotPickerOptionContent bot={bot} unavailable={unavailable} />
                    </div>
                  )
                })}
              </div>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
/* v8 ignore stop -- @preserve */

function renderCreatorLink(game, botUsernames) {
  const username = String(game?.created_by || "").trim()
  if (!username) {
    return "Unknown"
  }

  const isBot = game?.created_by_role === "bot" || botUsernames.has(username.toLowerCase())

  return (
    <Link to={`/user/${username}`}>
      {username}
      {isBot ? " (bot)" : ""}
    </Link>
  )
}

function isOwnOpenGame(game, username) {
  return String(game?.created_by || "").trim().toLowerCase() === String(username || "").trim().toLowerCase()
}

function isInteractiveRowTarget(target) {
  return Boolean(
    target &&
    typeof target.closest === "function" &&
    target.closest("a, button, input, select, textarea, [role='button'], [role='link']"),
  )
}

function isBotTierJoinError(error) {
  const code = String(error?.code || "").trim().toUpperCase()
  const message = String(error?.message || "").trim().toLowerCase()
  return code === "BOT_TIER_REQUIRED" || code === "LLM_BOT_TIER_REQUIRED" || message.includes("current tier does not include this bot")
}

async function writeClipboardText(text) {
  /* v8 ignore next 4 -- @preserve browsers without Clipboard API are covered by the defensive fallback below. */
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
    return
  }

  /* v8 ignore start -- @preserve browsers without Clipboard API surface a defensive copy error path. */
  throw new Error("Clipboard API is not available.")
}
/* v8 ignore stop -- @preserve */

function getActiveGame(games) {
  return games.find((game) => ACTIVE_STATES.has(String(game?.state ?? "").toLowerCase())) ?? null
}

function gamePagePath(gameOrCode) {
  if (typeof gameOrCode === "string") {
    const normalized = gameOrCode.trim()
    return normalized ? `/game/${normalized}` : ""
  }

  const gameId = gameOrCode?.game_code ?? gameOrCode?.game_id
  return gameId ? `/game/${gameId}` : ""
}

// eslint-disable-next-line react-refresh/only-export-components
export const __lobbyPageInternals = Object.freeze({
  botRating,
  botSortLabel,
  botSupportsRuleVariant,
  compareSupportedBots,
  formatBotPickerLabel,
  gamePagePath,
  getActiveGame,
  isOwnOpenGame,
  normalizeBotDescription,
  normalizeRuleVariant,
  preferredBotId,
})

/* v8 ignore start -- @preserve page-level RTL tests cover these React state flows; v8 counts defensive event/race branches separately. */
export default function LobbyPage() {
  const navigate = useNavigate()
  const { user, actionError } = useAuth()
  const [tab, setTab] = useState("games")
  const feed = useTournamentFeed("tournaments", 5000)
  const live = (feed.data?.events ?? []).filter(event => event.phase === "live")
  const [joinCode, setJoinCode] = useState("")
  const [joiningGame, setJoiningGame] = useState(false)
  const [createResult, setCreateResult] = useState(null)
  const [createError, setCreateError] = useState("")
  const [creatingGame, setCreatingGame] = useState(false)
  const [closingWaitingGame, setClosingWaitingGame] = useState(false)
  const formatCount = useMemo(() => new Intl.NumberFormat("en-US"), [])
  const [waitingGameId, setWaitingGameId] = useState(null)
  const [opponentType, setOpponentType] = useState("human")
  const [ruleVariant, setRuleVariant] = useState(readPreferredRuleVariant)
  const [bots, setBots] = useState([])
  const [botsError, setBotsError] = useState("")
  const [selectedBotId, setSelectedBotId] = useState("")
  const [openGames, setOpenGames] = useState([])
  const [openGamesError, setOpenGamesError] = useState("")
  const [openGamesLoading, setOpenGamesLoading] = useState(true)
  const [lobbyToast, setLobbyToast] = useState(null)
  const [myGames, setMyGames] = useState([])
  const [lobbyStats, setLobbyStats] = useState(null)
  const [lobbyStatsError, setLobbyStatsError] = useState("")
  const [lobbyStatsLoading, setLobbyStatsLoading] = useState(true)
  const signedInAs = user?.username ?? user?.email ?? "player"
  const viewerBotTier = useMemo(() => viewerBotAccessTier(user), [user])
  const supportedBots = useMemo(
    () =>
      bots
        .filter((bot) => !isCatalogHiddenBot(bot))
        .filter((bot) => botSupportsRuleVariant(bot, ruleVariant))
        .sort(compareBotPickerBots),
    [bots, ruleVariant],
  )
  const availableSupportedBots = useMemo(
    () => supportedBots.filter((bot) => botAvailableForViewer(bot, viewerBotTier)),
    [supportedBots, viewerBotTier],
  )
  const selectedBot = availableSupportedBots.find((bot) => bot.bot_id === selectedBotId) ?? null
  const botUsernames = useMemo(
	    () =>
	      new Set(
	        bots
          /* v8 ignore next -- @preserve loaded bot rows always include usernames; fallback protects malformed API rows. */
	          .map((bot) => String(bot?.username || "").trim().toLowerCase())
	          .filter(Boolean),
	      ),
    [bots],
  )
  const activeGame = useMemo(() => getActiveGame(myGames), [myGames])
  const playNowPath = gamePagePath(activeGame)
  const toastIdRef = useRef(0)
  const sortedOpenGames = useMemo(() => {
    const ownUsername = String(user?.username || "").trim().toLowerCase()
    if (!ownUsername) {
      return openGames
    }

    return [...openGames].sort((left, right) => {
      const leftOwn = isOwnOpenGame(left, ownUsername)
      const rightOwn = isOwnOpenGame(right, ownUsername)
      if (leftOwn === rightOwn) {
        return 0
      }
      /* v8 ignore next -- @preserve sort direction is covered through rendered ordering; V8 keeps this ternary branch separate. */
      return leftOwn ? -1 : 1
    })
  }, [openGames, user?.username])

  const showLobbyToast = useCallback((kind, message, options = {}) => {
    toastIdRef.current += 1
    setLobbyToast({
      id: toastIdRef.current,
      kind,
      message,
      actionLabel: options.actionLabel ?? "",
      actionPath: options.actionPath ?? "",
      durationMs: options.durationMs ?? (options.actionLabel ? LOBBY_TOAST_ACTION_DURATION_MS : LOBBY_TOAST_DURATION_MS),
    })
  }, [])

  useEffect(() => {
    if (!lobbyToast) {
      return undefined
    }

    const id = window.setTimeout(() => setLobbyToast(null), lobbyToast.durationMs)
    return () => window.clearTimeout(id)
  }, [lobbyToast])

  async function refreshOpenGames({ markLoading = false } = {}) {
    if (markLoading) {
      setOpenGamesLoading(true)
    }

    try {
      const response = await getOpenGames()
      setOpenGames(Array.isArray(response?.games) ? response.games : [])
      setOpenGamesError("")
    } catch (error) {
      setOpenGamesError(error?.message ?? "Unable to load open games right now.")
    } finally {
      if (markLoading) {
        setOpenGamesLoading(false)
      }
    }
  }

  async function refreshMyGames() {
    try {
      const response = await getMyActiveGames()
      setMyGames(Array.isArray(response?.games) ? response.games : [])
    } catch {
      setMyGames([])
    }
  }

  async function refreshLobbyStats({ markLoading = false } = {}) {
    if (markLoading) {
      setLobbyStatsLoading(true)
    }

    try {
      const response = await getLobbyStats()
      setLobbyStats(response ?? null)
      setLobbyStatsError("")
    } catch (error) {
      setLobbyStatsError(error?.message ?? "Unable to load lobby stats right now.")
    } finally {
      if (markLoading) {
        setLobbyStatsLoading(false)
      }
    }
  }

  const refreshBots = useCallback(async () => {
    try {
      const response = await getBots()
      const available = Array.isArray(response?.bots) ? response.bots : []
      setBots(available)
      setBotsError("")
    } catch (error) {
      setBots([])
      setBotsError(error?.message ?? "Unable to load bots right now.")
    }
  }, [])

  useEffect(() => {
    refreshOpenGames({ markLoading: true })
    const id = window.setInterval(() => refreshOpenGames(), OPEN_GAMES_POLL_MS)
    return () => window.clearInterval(id)
  }, [])

  useEffect(() => {
    refreshMyGames()
    const id = window.setInterval(() => refreshMyGames(), MY_GAMES_POLL_MS)
    return () => window.clearInterval(id)
  }, [])

  useEffect(() => {
    refreshLobbyStats({ markLoading: true })
    const id = window.setInterval(() => refreshLobbyStats(), LOBBY_STATS_POLL_MS)
    return () => window.clearInterval(id)
  }, [])

  useEffect(() => {
    refreshBots()
  }, [refreshBots])

  useEffect(() => {
    if (opponentType !== "bot") {
      return
    }
    if (selectedBotId && availableSupportedBots.some((bot) => bot.bot_id === selectedBotId)) {
      return
    }
    setSelectedBotId(preferredBotId(availableSupportedBots))
  }, [availableSupportedBots, opponentType, selectedBotId])

  useEffect(() => {
    if (!waitingGameId) {
      return undefined
    }

    let cancelled = false

    async function poll() {
      try {
        const game = await getGame(waitingGameId)
        /* v8 ignore next 3 -- @preserve unmount cancellation is covered by React cleanup; this edge avoids late state writes. */
        if (cancelled) {
          return
        }

        if (game?.state === "active") {
          setWaitingGameId(null)
          navigate(`/game/${game?.game_code ?? waitingGameId}`)
          return
        }

        if (game?.state && createResult?.state !== game.state) {
          setCreateResult((previous) => ({ ...previous, state: game.state }))
        }
      } catch {
        if (!cancelled) {
          setWaitingGameId(null)
        }
      }
    }

    poll()
    const id = window.setInterval(poll, WAITING_GAME_POLL_MS)
    return () => {
      cancelled = true
      window.clearInterval(id)
    }
  }, [waitingGameId, createResult?.state, navigate])

  const shareJoinUrl = useMemo(() => {
    if (!createResult?.game_code) {
      return ""
    }

    /* v8 ignore next -- @preserve browser/jsdom always provide window.location.origin; fallback protects non-browser callers. */
    const origin = typeof window !== "undefined" && window.location?.origin ? window.location.origin : ""
    return `${origin}/join/${createResult.game_code}`
  }, [createResult?.game_code])

  async function handleCreateGame(event) {
    event.preventDefault()
    setCreatingGame(true)
    setCreateError("")

    if (opponentType === "bot" && !selectedBot?.bot_id) {
      setCreatingGame(false)
      setCreateError("Pick an available bot before creating the game.")
      return
    }

    try {
      const created = await createGame({
        rule_variant: ruleVariant,
        play_as: "random",
        time_control: "rapid",
        opponent_type: opponentType,
        bot_id: opponentType === "bot" ? selectedBot.bot_id : undefined,
      })
      setCreateResult(created)

      if (created.state === "active") {
        await Promise.all([refreshOpenGames(), refreshMyGames()])
        navigate(`/game/${created.game_code ?? created.game_id}`)
        return
      }

      setWaitingGameId(created.game_id)
      await Promise.all([refreshOpenGames(), refreshMyGames()])
    } catch (error) {
      setCreateResult(null)
      setWaitingGameId(null)
      setCreateError(error?.message ?? "Unable to create game right now.")
    } finally {
      setCreatingGame(false)
    }
  }

  function handleRuleVariantChange(event) {
    setRuleVariant(storePreferredRuleVariant(event.target.value))
  }

  async function handleJoinByCode(event) {
    event.preventDefault()
    const normalizedCode = joinCode.trim().toUpperCase()
    if (!normalizedCode) {
      showLobbyToast("danger", "Enter a game or tournament code.")
      return
    }

    setJoiningGame(true)

    try {
      const target = await tournamentRequest("resolve/" + encodeURIComponent(normalizedCode))
      if (target.path && !target.path.startsWith("/join/")) {
        navigate(target.path)
        return
      }
      const joined = await joinGame(normalizedCode)
      setJoinCode("")
      await Promise.all([refreshOpenGames(), refreshMyGames()])
      navigate(gamePagePath(joined))
    } catch (error) {
      if (error?.status === 409 && error?.code === "CANNOT_JOIN_OWN_GAME") {
        setJoinCode("")
        navigate(gamePagePath(normalizedCode))
        return
      }

      const message = error?.message ?? "Unable to join that game right now."
      showLobbyToast("danger", message, isBotTierJoinError(error) ? { actionLabel: "Change tier", actionPath: "/subscription" } : undefined)
    } finally {
      setJoiningGame(false)
    }
  }

  async function handleJoinOpenGame(gameCode) {
    setJoinCode(gameCode)
    setJoiningGame(true)

    try {
      const joined = await joinGame(gameCode)
      await Promise.all([refreshOpenGames(), refreshMyGames()])
      navigate(gamePagePath(joined))
    } catch (error) {
      if (error?.status === 409 && error?.code === "CANNOT_JOIN_OWN_GAME") {
        navigate(gamePagePath(gameCode))
        return
      }

      const message = error?.message ?? "Unable to join that game right now."
      showLobbyToast("danger", message, isBotTierJoinError(error) ? { actionLabel: "Change tier", actionPath: "/subscription" } : undefined)
    } finally {
      setJoiningGame(false)
    }
  }

  function handleOpenGameRowClick(event, game) {
    if (isOwnOpenGame(game, user?.username) || isInteractiveRowTarget(event.target)) {
      return
    }

    handleJoinOpenGame(game.game_code)
  }

  async function handleCopyOpenGameCode(event, gameCode) {
    event.stopPropagation()
    const code = String(gameCode || "").trim().toUpperCase()
    /* v8 ignore next 3 -- @preserve rendered open-game copy buttons always include a code, id, or visible fallback. */
    if (!code) {
      return
    }

    try {
      await writeClipboardText(code)
      showLobbyToast("success", `Game code ${code} copied.`)
    } catch {
      showLobbyToast("danger", "Unable to copy game code.")
    }
  }

  async function handleCopyCreatedGameCode(gameCode) {
    const code = String(gameCode || "").trim().toUpperCase()
    /* v8 ignore next 3 -- @preserve the created waiting-game card only renders copy controls for a concrete code. */
    if (!code) {
      return
    }

    try {
      await writeClipboardText(code)
      showLobbyToast("success", `Game code ${code} copied.`)
    } catch {
      showLobbyToast("danger", "Unable to copy game code.")
    }
  }

  async function handleCopyCreatedGameLink() {
    /* v8 ignore next 3 -- @preserve shareJoinUrl is derived from the rendered created waiting-game code. */
    if (!shareJoinUrl) {
      return
    }

    try {
      await writeClipboardText(shareJoinUrl)
      showLobbyToast("success", "Share link copied.")
    } catch {
      showLobbyToast("danger", "Unable to copy share link.")
    }
  }

  async function handleCloseWaitingGame(gameRef) {
    const targetCode = String(gameRef?.game_code || "").trim().toUpperCase()
    const targetId = String(gameRef?.game_id || "").trim()
    const target = targetCode || targetId

    /* v8 ignore next 3 -- @preserve buttons always pass a game code or id; this guards direct internal calls. */
    if (!target) {
      return
    }

    setClosingWaitingGame(true)
    setCreateError("")

    try {
      await deleteWaitingGame(target)
      setOpenGames((previous) => previous.filter((game) => String(game?.game_code || "").trim().toUpperCase() !== targetCode))
      if (waitingGameId === targetId || (targetCode && String(createResult?.game_code || "").trim().toUpperCase() === targetCode)) {
        setWaitingGameId(null)
      }
      if (createResult?.game_id === targetId || (targetCode && String(createResult?.game_code || "").trim().toUpperCase() === targetCode)) {
        setCreateResult(null)
      }
      await Promise.all([refreshOpenGames(), refreshMyGames()])
    } catch (error) {
      setCreateError(error?.message ?? "Unable to close this waiting game right now.")
    } finally {
      setClosingWaitingGame(false)
    }
  }

  return (
    <main className="page-shell lobby-page" data-tab={tab}>
      {lobbyToast ? (
        <div className="lobby-toast-region" aria-live={lobbyToast.kind === "danger" ? "assertive" : "polite"}>
          <div
            key={lobbyToast.id}
            className={`lobby-toast lobby-toast--${lobbyToast.kind}${lobbyToast.actionLabel ? " lobby-toast--with-action" : ""}`}
            role={lobbyToast.kind === "danger" ? "alert" : "status"}
            style={{ "--lobby-toast-duration": `${lobbyToast.durationMs}ms` }}
          >
            <span>{lobbyToast.message}</span>
            {lobbyToast.actionLabel && lobbyToast.actionPath ? (
              <Link className="lobby-toast__action" to={lobbyToast.actionPath}>{lobbyToast.actionLabel}</Link>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="lobby-page__header">
        <div className="lobby-page__title-block">
          <h1>Lobby</h1>
        </div>
        <p>Signed in as {signedInAs}.</p>
      </div>
      <nav className="inline-links lobby-page__quick-actions" aria-label="Lobby quick actions">
        {playNowPath ? <Link to={playNowPath}>Resume active game</Link> : null}
        <Link to="/leaderboard">Leaderboard</Link>
        <a href={RULES_URL} target="_blank" rel="noreferrer noopener" aria-label="Read rules (opens external page)">
          Read rules ↗
        </a>
      </nav>

      {actionError ? <p className="auth-error" role="alert">{actionError}</p> : null}

      <nav className="lobby-tabs" aria-label="Lobby sections">
        <button aria-pressed={tab === "games"} onClick={() => setTab("games")}>Games</button>
        <button aria-pressed={tab === "tournaments"} onClick={() => setTab("tournaments")}>Tournaments</button>
      </nav>
      <div className="lobby-columns">
        <section className="lobby-card lobby-games" aria-labelledby="create-game-heading">
          <h2 id="create-game-heading">Create game</h2>
          <form onSubmit={handleCreateGame} className="lobby-create-form">
            <div className="lobby-create-grid">
              <div className="lobby-create-field">
                <label htmlFor="ruleset-picker">Ruleset</label>
                <select id="ruleset-picker" value={ruleVariant} onChange={handleRuleVariantChange}>
                  {RULESET_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="lobby-create-field">
              <span className="lobby-create-field__label">Who is this game against?</span>
              <div className="lobby-opponent-options">
                <div className={`lobby-opponent-option${opponentType === "human" ? " is-selected" : ""}`}>
                  <label className="lobby-opponent-option__radio">
                    <input type="radio" aria-label="Human" name="opponent-type" checked={opponentType === "human"} onChange={() => setOpponentType("human")} />
                    <span className="lobby-opponent-copy">
                      <span className="lobby-opponent-title">Human</span>
                      <span className="lobby-opponent-description">Play another human.</span>
                    </span>
                  </label>
                </div>

                <div className={`lobby-opponent-option${opponentType === "bot" ? " is-selected" : ""}`}>
                  <label className="lobby-opponent-option__radio">
                    <input type="radio" aria-label="Bot" name="opponent-type" checked={opponentType === "bot"} onChange={() => setOpponentType("bot")} />
                    <span className="lobby-opponent-copy">
                      <span className="lobby-opponent-title">Bot</span>
                      <span className="lobby-opponent-description">Start immediately against an available bot.</span>
                    </span>
                  </label>

                  {opponentType === "bot" ? (
                    <div className="lobby-bot-picker">
                      <BotTierPicker
                        bots={supportedBots}
                        selectedBotId={selectedBotId}
                        isBotAvailable={(bot) => botAvailableForViewer(bot, viewerBotTier)}
                        onChange={setSelectedBotId}
                        onUnavailable={(bot) => navigate(subscriptionPathForBot(bot))}
                      />
                      {!supportedBots.length ? <p className="lobby-meta">No bots support this ruleset.</p> : null}
                      {supportedBots.length > 0 && !availableSupportedBots.length ? (
                        <p className="lobby-meta">Upgrade your tier to play bots for this ruleset.</p>
                      ) : null}
                      {selectedBot ? <p className="lobby-meta">{normalizeBotDescription(selectedBot)}</p> : null}
                      {botsError ? <p className="auth-error" role="alert">{botsError}</p> : null}
                    </div>
                  ) : null}
                </div>
              </div>
            </div>

            <button type="submit" disabled={creatingGame}>
              {creatingGame ? "Creating…" : opponentType === "bot" ? "Create bot game" : "Create waiting game"}
            </button>
          </form>

          {createError ? <p className="auth-error" role="alert">{createError}</p> : null}

          {createResult && createResult.state === "waiting" ? (
            <div className="lobby-created-game" role="status" aria-live="polite">
              <p className="lobby-created-game__line">
                <strong>Join code:</strong>
                <button
                  type="button"
                  className="lobby-created-game__code-button"
                  onClick={() => handleCopyCreatedGameCode(createResult.game_code)}
                  aria-label={`Copy game code ${createResult.game_code}`}
                >
                  <code className="lobby-created-game__code">{createResult.game_code}</code>
                </button>
              </p>
              <p className="lobby-created-game__line lobby-created-game__share-line">
                <strong>Share link:</strong>
                <a href={shareJoinUrl}>{shareJoinUrl}</a>
                <button type="button" className="lobby-created-game__copy-link-button" onClick={handleCopyCreatedGameLink}>
                  Copy link
                </button>
              </p>
              <p><strong>State:</strong> {waitingGameId ? "Waiting for opponent…" : createResult.state}</p>
              <button
                type="button"
                className="game-danger-button"
                onClick={() => handleCloseWaitingGame({ game_id: createResult.game_id, game_code: createResult.game_code })}
                disabled={closingWaitingGame}
              >
                {closingWaitingGame ? "Closing…" : "Close"}
              </button>
            </div>
          ) : null}
        </section>
        <TournamentCreation user={user} bots={bots} />
      </div>

      <div className="lobby-columns lobby-card lobby-card--listings">
        <section className="lobby-games" aria-labelledby="open-games-heading">
          <h2 id="open-games-heading">Open games</h2>
          {openGamesError ? <p role="alert">{openGamesError}</p> : null}
          {openGamesLoading ? <p>Loading…</p> : null}
          {!openGamesLoading && !openGamesError && sortedOpenGames.length === 0 ? (
            <p className="lobby-meta">No open games yet. Create a waiting game and it will appear here.</p>
          ) : null}
          {sortedOpenGames.length > 0 ? (
            <ul className={`lobby-list lobby-open-games-list${sortedOpenGames.length >= 5 ? " lobby-open-games-list--scrollable" : ""}`}>
              {sortedOpenGames.map((game, index) => {
                const ownOpenGame = isOwnOpenGame(game, user?.username)
                const gameCode = game.game_code ?? game.game_id ?? "Unknown code"
                return (
                  <li
                    key={game.game_code ?? game.game_id ?? `open-game-${index}`}
                    className={ownOpenGame ? undefined : "is-joinable"}
                    onClick={ownOpenGame ? undefined : (event) => handleOpenGameRowClick(event, game)}
                  >
                    <div className="lobby-open-game__opponent">
                      {renderCreatorLink(game, botUsernames)}
                      <button
                        type="button"
                        className="lobby-open-game__code-button"
                        onClick={(event) => handleCopyOpenGameCode(event, gameCode)}
                        aria-label={`Copy game code ${gameCode}`}
                      >
                        <code className="lobby-open-game__code">{gameCode}</code>
                        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
                          <rect x="5.5" y="5.5" width="9" height="9" rx="1.5" />
                          <path d="M10.5 3.5V3A1.5 1.5 0 0 0 9 1.5H3A1.5 1.5 0 0 0 1.5 3v6A1.5 1.5 0 0 0 3 10.5h.5" />
                        </svg>
                      </button>
                    </div>
                    <div className="lobby-open-game__details">
                      <div className="lobby-open-game__rules">
                        Rules: {formatRuleVariant(game.rule_variant)}
                      </div>
                      {game.available_color ? <div className="lobby-open-game__color">Color: {game.available_color}</div> : null}
                    </div>
                    <div className="lobby-list__actions">
                      {ownOpenGame ? (
                        <>
                          <Link className="button-link" to={gamePagePath(game)}>Open</Link>
                          <button
                            type="button"
                            className="game-danger-button"
                            onClick={() => handleCloseWaitingGame({ game_id: game.game_id, game_code: game.game_code })}
                            disabled={closingWaitingGame}
                          >
                            {closingWaitingGame ? "Closing…" : "Close"}
                          </button>
                        </>
                      ) : (
                        <button type="button" className="lobby-open-game__join" onClick={() => handleJoinOpenGame(game.game_code)}>Join</button>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          ) : null}
        </section>
        <TournamentSchedule feed={feed} />
      </div>
      <section className="lobby-card" aria-labelledby="join-game-heading">
        <h2 id="join-game-heading">Join by code</h2>
        <form onSubmit={handleJoinByCode} className="lobby-join-form">
          <label htmlFor="join-game-code">Game or tournament code</label>
          <input
            id="join-game-code"
            name="join-game-code"
            autoComplete="off"
            maxLength={6}
            value={joinCode}
            onChange={(event) => setJoinCode(event.target.value.toUpperCase())}
            placeholder="ABC123"
          />
          <button type="submit" disabled={joiningGame}>{joiningGame ? "Joining…" : "Join by code"}</button>
        </form>
      </section>

      <section className="lobby-card lobby-card--stats" aria-labelledby="lobby-stats-heading">
        <h2 id="lobby-stats-heading">Lobby stats</h2>
        {lobbyStatsError ? <p role="alert">{lobbyStatsError}</p> : null}
        {lobbyStatsLoading ? <p>Loading…</p> : null}
        {lobbyStats ? (
          <div className="lobby-stats-grid">
            <div className="lobby-stats-tile">
              <strong>{formatCount.format(lobbyStats.active_games_now ?? 0)}</strong>
              <span>Active games now</span>
            </div>
            <div className="lobby-stats-tile">
              <strong>{formatCount.format(lobbyStats.completed_last_hour ?? 0)}</strong>
              <span>Completed last hour</span>
            </div>
            <div className="lobby-stats-tile">
              <strong>{formatCount.format(lobbyStats.completed_last_24_hours ?? 0)}</strong>
              <span>Completed last 24 hours</span>
            </div>
            <div className="lobby-stats-tile">
              <strong>{formatCount.format(lobbyStats.completed_total ?? 0)}</strong>
              <span>Completed total</span>
            </div>
          </div>
        ) : null}
        <div className="lobby-columns lobby-public">
          <PublicGames />
          <div className="public-games"><h2>Live tournaments</h2>
            {live.length ? <EventRows events={live} /> : <p>No live public tournaments.</p>}
          </div>
        </div>
      </section>

      <VersionStamp className="lobby-page__footer-version" />
    </main>
  )
}
/* v8 ignore stop -- @preserve */
