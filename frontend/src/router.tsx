import { lazy, Suspense, type ComponentType } from "react";
import { createBrowserRouter } from "react-router";

import { Layout } from "./components/Layout";
import { Loading, Page } from "./components/ui";
import { Home } from "./pages/Home";

// Home loads with the app; every other page is fetched when first visited.
function page(load: () => Promise<Record<string, ComponentType>>, name: string) {
  const C = lazy(() => load().then((m) => ({ default: m[name] })));
  return (
    <Suspense fallback={<Page><Loading /></Page>}>
      <C />
    </Suspense>
  );
}

export const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { path: "/", element: <Home /> },
      { path: "/race/:season?/:round?", element: page(() => import("./pages/RacePage"), "RacePage") },
      { path: "/qualifying/:season?/:round?", element: page(() => import("./pages/QualiPage"), "QualiPage") },
      { path: "/grid-lab", element: page(() => import("./pages/GridLab"), "GridLab") },
      { path: "/championship/:season?", element: page(() => import("./pages/Championship"), "Championship") },
      { path: "/simulator", element: page(() => import("./pages/Simulator"), "Simulator") },
      { path: "/drivers/:season?", element: page(() => import("./pages/Drivers"), "Drivers") },
      { path: "/driver/:driverId/:season?", element: page(() => import("./pages/DriverPage"), "DriverPage") },
      { path: "/season/:season?", element: page(() => import("./pages/SeasonReview"), "SeasonReview") },
      { path: "/how-it-works", element: page(() => import("./pages/ModelPage"), "ModelPage") },
      { path: "*", element: page(() => import("./pages/NotFound"), "NotFound") },
    ],
  },
]);
