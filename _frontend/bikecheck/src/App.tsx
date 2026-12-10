import { useCallback, useEffect, useRef, type ReactElement } from "react";
import { Navigate, Outlet, Route, Routes, useNavigate } from "react-router-dom";
import { Center } from "@mantine/core";
import logoOnly from "@/assets/logo_only.svg";
import { Dashboard } from "@/features/dashboard_page/Dashboard";
import { AppLayout } from "@/layout/AppLayout";
import { Bikes } from "@/features/bikes_page/Bikes";
import { BikeDetail } from "@/features/bikes_page/BikeDetail";
import { BikeEdit } from "@/features/bike_edit_page/BikeEdit";
import { Setup } from "@/features/setup_page/Setup";
import { AddBikeIdentity } from "@/features/add_bike_page/AddBikeIdentity";
import { AddBikeGate } from "@/features/billing/ui/AddBikeGate";
import { BikeLimitSheet } from "@/features/billing/ui/BikeLimitSheet";
import { Service } from "@/features/service_page/Service";
import { ServiceHistory } from "@/features/service_page/ServiceHistory";
import { AddService } from "@/features/add_service_page/AddService";
import { Rides } from "@/features/rides_page/Rides";
import { Chat } from "@/features/chat_page/Chat";
import { Login } from "@/features/login_page/Login";
import { Settings } from "@/features/settings_page/Settings";
import { ProManagePage } from "@/features/settings_page/ProManagePage";
import { PRO_MANAGE_PATH } from "@/features/billing/proManage";
import { Notifications } from "@/features/notification_page/Notifications";
import { StravaConnected } from "@/features/strava_connected_page/StravaConnected";
import { InAppNotification } from "@/components/InAppNotification";
import { OfflineModal } from "@/components/OfflineModal";
import { NetworkError } from "@/api/client";
import { usePushNotifications } from "@/hooks/usePushNotifications";
import { useAppLinks } from "@/hooks/useAppLinks";
import { useHideLaunchSplash } from "@/hooks/useHideLaunchSplash";
import { useCurrentUser, useUpdateUser } from "@/features/users/users.queries";
import { useWelcomeStore } from "@/store/store";
import { PublicReport } from "@/features/report/ui/PublicReport";
import { Reports } from "@/features/report_page/Reports";
import { FirstWelcome } from "@/features/onboarding/ui/FirstWelcome";
import { WelcomeReplay } from "@/features/onboarding_page/WelcomeReplay";
import { Follows } from "@/features/follow_page/Follows";
import { Legal } from "@/features/legal_page/Legal";
import { VerifyEmail } from "@/features/verify_email_page/VerifyEmail";
import { UserProfile } from "@/features/profile_page/UserProfile";
import { UserProfileBike } from "@/features/profile_page/UserProfileBike";
import { PublicProfile } from "@/features/profile_page/PublicProfile";
import { PublicProfileBike } from "@/features/profile_page/PublicProfileBike";
import { applyLanguage, visitorLanguage } from "./i18n";

function App(): ReactElement {
  // The App Link listener lives above the auth gate: a Verification Email's link arrives
  // while nobody is signed in, so the Strava listener inside the shell would never see it.
  useAppLinks();

  return (
    <Routes>
      <Route element={<PublicRoutes />}>
        {/* Public routes remain outside the authentication gate. A share link opens the
            report and nothing else: no nav, no tab bar, no session fetch. */}
        <Route path="/r/:token" element={<PublicReport />} />
        {/* Somebody's garage the way a link in a chat opens it: no session, no shell, the
            design's own look. Every open counts a view, so the page is read once per load. */}
        <Route path="/u/:handle" element={<PublicProfile />} />
        <Route path="/u/:handle/:bikeId" element={<PublicProfileBike />} />
        {/* The registration checkbox links to the terms, so they have to open without a
            session. Logged in, the same route serves the Settings rows. */}
        <Route path="/legal/:document" element={<Legal />} />
        {/* The link in a Verification Email lands here while nobody is signed in (ADR 0031):
            no session fetch, no nav, one button. */}
        <Route path="/verify-email" element={<VerifyEmail />} />
      </Route>
      <Route path="/*" element={<ProtectedApp />} />
    </Routes>
  );
}

// Public pages wait for no session, so the launch splash goes as soon as one mounts.
function PublicRoutes(): ReactElement {
  useHideLaunchSplash(true);
  return <Outlet />;
}

// Renders routes that require an authenticated user.
function ProtectedApp(): ReactElement {
  const {
    data: user,
    isLoading: isUserLoading,
    isError: isUserError,
    error: userError,
    refetch: refetchUser,
  } = useCurrentUser();
  // Holds the launch splash over the session check, so it fades straight into the first screen.
  useHideLaunchSplash(!isUserLoading);
  const { mutate: patchUser } = useUpdateUser();
  const welcomeLeftBy = useWelcomeStore((state) => state.leftBy);
  const navigate = useNavigate();

  // Memoizes the notification handler to avoid resubscribing native listeners.
  const openNotificationRoute = useCallback(
    (route: string): void => {
      navigate(route);
    },
    [navigate],
  );
  const { foregroundNotification, dismiss: dismissNotification } = usePushNotifications(openNotificationRoute);
  const userId = user?.id;
  const userLanguage = user?.language;
  const isLoggedIn = Boolean(user);
  // Tracks session resolution so only a new login redirects to the dashboard.
  const wasLoggedIn = useRef<boolean | null>(null);

  // Redirects new logins to the dashboard while preserving restored routes.
  useEffect(() => {
    if (isUserLoading) return;
    if (isLoggedIn && wasLoggedIn.current === false) {
      navigate("/", { replace: true });
    }
    wasLoggedIn.current = isLoggedIn;
  }, [isLoggedIn, isUserLoading, navigate]);

  // A Google sign-up arrives with no language: it keeps the one the visitor saw while signed out.
  useEffect(() => {
    if (userId === undefined) return;
    if (userLanguage) {
      void applyLanguage(userLanguage);
      return;
    }
    patchUser({ id: userId, data: { language: visitorLanguage() } });
  }, [userId, userLanguage, patchUser]);

  // Offline at launch says nothing about the session, so it must not fall through to Login.
  const isOfflineAtLaunch = userError instanceof NetworkError;

  if (isUserLoading || isOfflineAtLaunch) {
    return (
      <Center style={{ minHeight: "100dvh" }} bg="background.9">
        <img src={logoOnly} alt="BikeCheck" className="w-32" />
        <OfflineModal opened={isOfflineAtLaunch} onReconnected={() => void refetchUser()} />
      </Center>
    );
  }

  if (isUserError || !user) {
    console.log("User not logged in or error fetching user:", isUserError, user);
    return <Login />;
  }

  return (
    <>
      {/* Shows foreground pushes that receive no system tray notification. */}
      {foregroundNotification && <InAppNotification notification={foregroundNotification} onDismiss={dismissNotification} />}

      {user.welcome_seen_at === null && welcomeLeftBy !== user.id && <FirstWelcome userId={user.id} />}

      <BikeLimitSheet />

      <Routes>
        <Route element={<AppLayout />}>
          <Route path="/" element={<Dashboard />} />
          <Route path="/bikes" element={<Bikes />} />
          {/* Must precede the parameterized bike route. */}
          <Route
            path="/bikes/new"
            element={
              <AddBikeGate>
                <AddBikeIdentity />
              </AddBikeGate>
            }
          />
          <Route path="/bikes/:id" element={<BikeDetail />} />
          <Route path="/bikes/:id/edit" element={<BikeEdit />} />
          <Route path="/bikes/:id/setup" element={<Setup />} />
          <Route path="/bikes/:id/history" element={<ServiceHistory />} />
          <Route path="/reports" element={<Reports />} />
          {/* Whom I follow and who follows me; ?tab=followers opens the second tab. */}
          <Route path="/follows" element={<Follows />} />
          <Route path="/service" element={<Service />} />
          <Route path="/service/new" element={<AddService />} />
          <Route path="/service/history" element={<ServiceHistory />} />
          <Route path="/rides" element={<Rides />} />
          <Route path="/chat" element={<Chat />} />
          {/* The account moved into Settings; old links still land on it. */}
          <Route path="/profile" element={<Navigate to="/settings" replace />} />
          <Route path="/settings" element={<Settings />} />
          <Route path={PRO_MANAGE_PATH} element={<ProManagePage />} />
          <Route path="/notifications" element={<Notifications />} />
          {/* Somebody's garage, and my own the way others see it. */}
          <Route path="/users/:handle" element={<UserProfile />} />
          <Route path="/users/:handle/:bikeId" element={<UserProfileBike />} />
          {/* Handles the completed Strava OAuth deep link. */}
          <Route path="/strava-connected" element={<StravaConnected />} />
          <Route path="/welcome" element={<WelcomeReplay />} />
        </Route>
      </Routes>
    </>
  );
}

export default App;
