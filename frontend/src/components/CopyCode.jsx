import { useEffect, useState } from "react"
import "./CopyCode.css"

export default function CopyCode({ code, kind = "game" }) {
  const value = String(code ?? "").trim().toUpperCase()
  const [result, setResult] = useState(null)

  useEffect(() => {
    if (!result) return
    const timer = setTimeout(() => setResult(null), 2000)
    return () => clearTimeout(timer)
  }, [result])

  async function copy(event) {
    event.stopPropagation()
    try {
      await navigator.clipboard.writeText(value)
      setResult({ value, copied: true })
    } catch {
      setResult({ value, copied: false })
    }
  }

  if (!value) return null
  const feedback = result?.value === value
  return (
    <button type="button" className="copy-code" onClick={copy} aria-label={`Copy ${kind} code ${value}`}>
      <code>{value}</code>
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
        {feedback ? (
          <path strokeWidth="2" d={result.copied ? "M2 8l4 4 8-9" : "M3 3l10 10M3 13L13 3"} />
        ) : <>
          <rect x="5.5" y="5.5" width="9" height="9" rx="1.5" />
          <path d="M10.5 3.5V3A1.5 1.5 0 0 0 9 1.5H3A1.5 1.5 0 0 0 1.5 3v6A1.5 1.5 0 0 0 3 10.5h.5" />
        </>}
      </svg>
      {feedback && <span role={result.copied ? "status" : "alert"}>
        {result.copied ? "Copied" : "Failed"}
      </span>}
    </button>
  )
}
