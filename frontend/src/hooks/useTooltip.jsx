import { useEffect, useId, useState } from "react"
import { createPortal } from "react-dom"

export function useTooltip(label, width = 208) {
  const id = useId()
  const [position, setPosition] = useState(null)
  useEffect(() => {
    if (!position) return undefined
    const dismiss = () => setPosition(null)
    const escape = (event) => { if (event.key === "Escape") dismiss() }
    document.addEventListener("keydown", escape)
    window.addEventListener("scroll", dismiss, true)
    window.addEventListener("resize", dismiss)
    return () => {
      document.removeEventListener("keydown", escape)
      window.removeEventListener("scroll", dismiss, true)
      window.removeEventListener("resize", dismiss)
    }
  }, [position])
  function show(event) {
    const rect = event.currentTarget.getBoundingClientRect()
    setPosition({ root: event.currentTarget.closest("dialog") ?? document.body,
      style: { maxWidth: "min(" + width + "px, calc(100vw - 16px))", left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 16)),
        ...(rect.bottom + 48 > window.innerHeight ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }) } })
  }
  return {
    show,
    hide: () => setPosition(null),
    description: position ? id : undefined,
    tooltip: position ? createPortal(<span role="tooltip" id={id} className="app-tooltip" style={position.style}>{label}</span>, position.root) : null,
  }
}
