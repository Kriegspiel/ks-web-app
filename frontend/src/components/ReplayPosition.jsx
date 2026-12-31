import ChessBoard from "./ChessBoard"
import { previousFullFenForPlyGroup, reviewOverlays } from "../utils/reviewLog"

export default function ReplayPosition({ moves, group, attempts = group?.moves, fen, pieces, perspective = "referee", orientation }) {
  const overlay = reviewOverlays(group && { ...group, moves: attempts },
    previousFullFenForPlyGroup(moves, group), perspective)
  return <ChessBoard boardFen={fen} orientation={orientation} pieceAssets={pieces} disabled
    captureSquares={overlay.captureSquares} overlayArrows={overlay.arrows} overlayBadges={overlay.badges} />
}
