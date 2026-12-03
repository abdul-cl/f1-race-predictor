import { Link } from "react-router";

import { Page } from "../components/ui";

export function NotFound() {
  return (
    <Page>
      <p className="display text-7xl text-asphalt-600">404</p>
      <h1 className="mt-6 text-3xl font-bold">Page not found</h1>
      <p className="mt-3 max-w-lg text-asphalt-300">The address may be mistyped, or the page may have moved.</p>
      <Link to="/" className="btn btn-primary mt-8">Go to the home page</Link>
    </Page>
  );
}
