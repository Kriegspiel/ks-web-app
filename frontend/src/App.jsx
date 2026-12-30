import { BrowserRouter, Link, Navigate, Outlet, Route, Routes, useLocation } from "react-router"
import AppHeader from "./components/AppHeader"
import AppFooter from "./components/AppFooter"
import VersionStamp from "./components/VersionStamp"
import AttributionCapture from "./components/AttributionCapture"
import { AuthProvider } from "./context/AuthContext"
import { ThemeProvider } from "./context/ThemeContext"
import { useAuth } from "./hooks/useAuth"
import { ShortCode, TournamentIndex } from "./pages/TournamentLists"
import TournamentPage from "./pages/TournamentPage"
import LobbyPage from "./pages/LobbyPage"
import JoinPage from "./pages/JoinPage"
import LoginPage from "./pages/LoginPage"
import RegisterPage from "./pages/RegisterPage"
import GamePage from "./pages/GamePage"
import WatchPage from "./pages/WatchPage"
import { ReplayLayout } from "./pages/FinishedWatch"
import ReviewPage from "./pages/Review"
import TutorPage from "./pages/Tutor"
import { AchievementPage } from "./components/Achievements"
import ProfilePage from "./pages/Profile"
import GameHistoryPage from "./pages/GameHistory"
import LeaderboardPage from "./pages/Leaderboard"
import AcquisitionReportPage from "./pages/AcquisitionReport"
import BotMatrixReportPage from "./pages/BotMatrixReport"
import BotsReportPage from "./pages/BotsReport"
import GuestsReportPage from "./pages/GuestsReport"
import TechIndexPage from "./pages/TechIndex"
import UsersReportPage from "./pages/UsersReport"
import SettingsPage from "./pages/Settings"
import SubscriptionPage from "./pages/Subscription"
import "./App.css"

function LoadingPage() {
  return (
    <main className="page-shell" aria-live="polite">
      <h1>Loading session…</h1>
      <p>Checking your current login status.</p>
    </main>
  )
}

function AppLayout() {
  return (
    <div className="app-layout">
      <AppHeader />
      <Outlet />
      <VersionStamp />
      <AppFooter />
    </div>
  )
}

function normalizeRedirectTarget(fromState) {
  const path = `${fromState?.pathname ?? ""}${fromState?.search ?? ""}${fromState?.hash ?? ""}`
  if (!path || path.startsWith("/auth/")) {
    return "/lobby"
  }
  return path
}

function RequireAuth({ children }) {
  const { isAuthenticated, bootstrapping } = useAuth()
  const location = useLocation()

  if (bootstrapping) {
    return <LoadingPage />
  }

  if (!isAuthenticated) {
    return (
      <Navigate
        to="/auth/login"
        replace
        state={{
          from: {
            pathname: location.pathname,
            search: location.search,
            hash: location.hash,
          },
        }}
      />
    )
  }

  return children
}

function TechAccessDeniedPage() {
  return (
    <main className="page-shell leaderboard-page">
      <h1>Tech</h1>
      <p className="page-meta-stamp">Tech reports are private.</p>
    </main>
  )
}

function RequireTechAccess({ children }) {
  const { isAuthenticated, bootstrapping, user } = useAuth()
  const location = useLocation()

  if (bootstrapping) {
    return <LoadingPage />
  }

  if (!isAuthenticated) {
    return (
      <Navigate
        to="/auth/login"
        replace
        state={{
          from: {
            pathname: location.pathname,
            search: location.search,
            hash: location.hash,
          },
        }}
      />
    )
  }

  if (user?.can_view_tech_reports !== true) {
    return <TechAccessDeniedPage />
  }

  return children
}

function TutorNotFoundPage() {
  return (
    <main className="page-shell tutor-not-found-page">
      <h1>Page not found</h1>
      <p>This private page is not available for your account.</p>
      <Link className="button-link button-link--primary" to="/lobby">Return to lobby</Link>
    </main>
  )
}

function RequireTutorAccess({ children }) {
  const { isAuthenticated, bootstrapping, user } = useAuth()
  const location = useLocation()

  if (bootstrapping) {
    return <LoadingPage />
  }

  if (!isAuthenticated) {
    return (
      <Navigate
        to="/auth/login"
        replace
        state={{
          from: {
            pathname: location.pathname,
            search: location.search,
            hash: location.hash,
          },
        }}
      />
    )
  }

  if (user?.can_use_tutor !== true) {
    return <TutorNotFoundPage />
  }

  return children
}

function RedirectIfAuthenticated({ children }) {
  const { isAuthenticated, bootstrapping } = useAuth()
  const location = useLocation()

  if (bootstrapping) {
    return <LoadingPage />
  }

  if (isAuthenticated) {
    const destination = normalizeRedirectTarget(location.state?.from)
    return <Navigate to={destination} replace />
  }

  return children
}

export function AppRoutes() {
  return (
    <>
      <AttributionCapture />
      <Routes>
        <Route element={<AppLayout />}>
          <Route
            path="/"
            element={(
              <RequireAuth>
                <LobbyPage />
              </RequireAuth>
            )}
          />
          <Route
            path="/auth/login"
            element={(
              <RedirectIfAuthenticated>
                <LoginPage />
              </RedirectIfAuthenticated>
            )}
          />
          <Route
            path="/auth/register"
            element={(
              <RedirectIfAuthenticated>
                <RegisterPage />
              </RedirectIfAuthenticated>
            )}
          />
          <Route
            path="/lobby"
            element={(
              <RequireAuth>
                <LobbyPage />
              </RequireAuth>
            )}
          />
          <Route path="/tournaments/mine" element={<RequireAuth><TournamentIndex key="mine" scope="mine" /></RequireAuth>} />
          <Route path="/tournaments/history" element={<TournamentIndex key="history" scope="history" />} />
          <Route path="/tournaments/:code" element={<TournamentPage />} />
          <Route path="/:code" element={<ShortCode />} />
          <Route path="/join/:gameCode" element={<JoinPage />} />
          <Route
            path="/game/:gameCode"
            element={(
              <RequireAuth>
                <GamePage />
              </RequireAuth>
            )}
          />
          <Route path="/game/:gameCode" element={<ReplayLayout />}>
            <Route path="watch" element={<WatchPage />} />
            <Route path="review" element={<RequireAuth><ReviewPage /></RequireAuth>} />
          </Route>
          <Route
            path="/game/:gameCode/review/tutor"
            element={(
              <RequireTutorAccess>
                <TutorPage />
              </RequireTutorAccess>
            )}
          />
          <Route path="/tutor" element={<RequireTutorAccess><TutorPage /></RequireTutorAccess>} />
          <Route path="/achievements/:badgeId?/:username?" element={<AchievementPage />} />
          <Route path="/user/:username" element={<ProfilePage />} />
          <Route path="/user/:username/games" element={<GameHistoryPage />} />
          <Route path="/leaderboard" element={<LeaderboardPage />} />
          <Route
            path="/tech"
            element={(
              <RequireTechAccess>
                <TechIndexPage />
              </RequireTechAccess>
            )}
          />
          <Route
            path="/tech/bots-report"
            element={(
              <RequireTechAccess>
                <BotsReportPage />
              </RequireTechAccess>
            )}
          />
          <Route
            path="/tech/bot-matrix"
            element={(
              <RequireTechAccess>
                <BotMatrixReportPage />
              </RequireTechAccess>
            )}
          />
          <Route
            path="/tech/guests-report"
            element={(
              <RequireTechAccess>
                <GuestsReportPage />
              </RequireTechAccess>
            )}
          />
          <Route
            path="/tech/users-report"
            element={(
              <RequireTechAccess>
                <UsersReportPage />
              </RequireTechAccess>
            )}
          />
          <Route
            path="/tech/acquisition-report"
            element={(
              <RequireTechAccess>
                <AcquisitionReportPage />
              </RequireTechAccess>
            )}
          />
          <Route
            path="/settings"
            element={(
              <RequireAuth>
                <SettingsPage />
              </RequireAuth>
            )}
          />
          <Route
            path="/subscription"
            element={<SubscriptionPage />}
          />
          <Route
            path="/subcription"
            element={<SubscriptionPage />}
          />
        </Route>
      </Routes>
    </>
  )
}

export function AppProviders({ children }) {
  return (
    <ThemeProvider>
      <AuthProvider>{children}</AuthProvider>
    </ThemeProvider>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <AppProviders>
        <AppRoutes />
      </AppProviders>
    </BrowserRouter>
  )
}
