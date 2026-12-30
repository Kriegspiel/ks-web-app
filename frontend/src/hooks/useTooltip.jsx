import { useEffect, useId, useState } from "react"
import { createPortal } from "react-dom"

export function useTooltip(label, width = 208, beside) {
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
  function show({ currentTarget }) {
    const { left, top, bottom } = currentTarget.getBoundingClientRect()
    const { innerWidth, innerHeight } = window
    const style = beside && left >= width + 8
      ? { left: left - width, top: top - 6 }
      : {
          maxWidth: Math.min(width, innerWidth - 16),
          left: Math.max(8, Math.min(left, innerWidth - width - 16)),
          ...(bottom + 48 > innerHeight ? { bottom: innerHeight - top + 6 } : { top: bottom + 6 }),
        }
    setPosition({ root: currentTarget.closest("dialog") ?? document.body, style })
  }
  return {
    show,
    hide: () => setPosition(null),
    description: position ? id : undefined,
    tooltip: position ? createPortal(<span role="tooltip" id={id} className="app-tooltip" style={position.style}>{label}</span>, position.root) : null,
  }
}
