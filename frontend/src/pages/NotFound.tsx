import { Link } from "react-router";

import { Page } from "../components/ui";
import { usePageTitle } from "../components/ShareButton";

/** A wrong address, told the way a timing screen tells you a lap went wide: struck out for track limits. */
export function NotFound() {
  usePageTitle("Lap time deleted");
  return (
    <Page>
      <p className="tnum display text-6xl text-asphalt-500 line-through decoration-kerb decoration-[6px] sm:text-8xl">1:24.404</p>
      <h1 className="mt-8 text-3xl font-bold">Lap time deleted</h1>
      <p className="mt-3 max-w-lg text-asphalt-300">
        This address ran wide of the track. It may be mistyped, or the page may have moved.
      </p>
      <Link to="/" className="btn btn-primary mt-8">Go to the home page</Link>
    </Page>
  );
}
