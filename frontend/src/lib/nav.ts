/** A page in the site's menu, with the one line that says what it's for. */
export interface Page {
  to: string;
  label: string;
  note: string;
}

/** The pages in the menu, in order: the desktop bar and the phone menu both list these. */
export const LINKS: Page[] = [
  { to: "/race", label: "Race", note: "Who wins, and everyone's odds" },
  { to: "/qualifying", label: "Qualifying", note: "Who takes pole" },
  { to: "/grid-lab", label: "Grid Lab", note: "Line up your own grid" },
  { to: "/championship", label: "Championship", note: "The title fight, round by round" },
  { to: "/season", label: "Rewind", note: "How sure the model was, race by race" },
  { to: "/simulator", label: "Simulator", note: "Play out the rest of a season" },
  { to: "/drivers", label: "Drivers", note: "Every driver's season in numbers" },
  { to: "/how-it-works", label: "How it works", note: "Inside the model, and how often it's right" },
];
