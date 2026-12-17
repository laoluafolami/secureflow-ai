import { Suspense, lazy, useMemo } from "react";
import { Navigate, RouterProvider, createBrowserRouter, type RouteObject } from "react-router-dom";

import { DashboardShell } from "../features/dashboard/components/DashboardShell";
import { RouteLoading, RouteNotFound } from "../routes/RouteStates";
import { SignInPage } from "../routes/SignInPage";
import { SignUpPage } from "../routes/SignUpPage";
import { GuestOnlyRoute, ProtectedRoute, SIGN_IN_PATH, WORKSPACE_PATH } from "../routes/guards";

/**
 * Application routes.
 *
 * `routes` is exported as plain data so tests can mount it with
 * `createMemoryRouter`; the browser router itself is created inside
 * `AppRouter`, keeping route imports free of history side effects.
 *
 * The authenticated workspace screens are split into their own chunks: the
 * shell, guards and auth screens form the entry bundle, and a dashboard screen
 * is fetched the first time it is visited. The shell and the standalone profile
 * route each provide their own Suspense boundary, so a pending chunk never
 * blanks the sidebar or header.
 *
 * The protected area has two shapes: the dashboard screens share the
 * `DashboardShell` (sidebar + header), while `/profile` keeps the standalone T6
 * profile page. The guard is UX only — RLS is the security boundary.
 */

const OverviewPage = lazy(() =>
  import("../features/dashboard/pages/OverviewPage").then((module) => ({
    default: module.OverviewPage,
  })),
);
const RepositoriesPage = lazy(() =>
  import("../features/dashboard/pages/RepositoriesPage").then((module) => ({
    default: module.RepositoriesPage,
  })),
);
const FindingsPage = lazy(() =>
  import("../features/dashboard/pages/FindingsPage").then((module) => ({
    default: module.FindingsPage,
  })),
);
const ScansPage = lazy(() =>
  import("../features/dashboard/pages/ScansPage").then((module) => ({
    default: module.ScansPage,
  })),
);
const RemediationPage = lazy(() =>
  import("../features/dashboard/pages/RemediationPage").then((module) => ({
    default: module.RemediationPage,
  })),
);
const SettingsPage = lazy(() =>
  import("../features/dashboard/pages/SettingsPage").then((module) => ({
    default: module.SettingsPage,
  })),
);
const ProfilePage = lazy(() =>
  import("../routes/ProfilePage").then((module) => ({ default: module.ProfilePage })),
);

export const routes: RouteObject[] = [
  { path: "/", element: <Navigate to={WORKSPACE_PATH} replace /> },
  {
    element: <GuestOnlyRoute />,
    children: [
      { path: SIGN_IN_PATH, element: <SignInPage /> },
      { path: "/sign-up", element: <SignUpPage /> },
    ],
  },
  {
    element: <ProtectedRoute />,
    children: [
      {
        element: <DashboardShell />,
        children: [
          { path: "/dashboard", element: <OverviewPage /> },
          { path: "/repositories", element: <RepositoriesPage /> },
          { path: "/findings", element: <FindingsPage /> },
          { path: "/scans", element: <ScansPage /> },
          { path: "/remediation", element: <RemediationPage /> },
          { path: "/settings", element: <SettingsPage /> },
        ],
      },
      {
        path: "/profile",
        element: (
          <Suspense fallback={<RouteLoading />}>
            <ProfilePage />
          </Suspense>
        ),
      },
    ],
  },
  // Unknown paths render a fallback instead of redirecting, so a typo never
  // masquerades as a successful navigation.
  { path: "*", element: <RouteNotFound /> },
];

export function AppRouter() {
  const router = useMemo(() => createBrowserRouter(routes), []);
  return <RouterProvider router={router} />;
}
