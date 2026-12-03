import { setTheme, useTheme } from "../lib/theme";

/** Sun / moon switch. The icon shows the theme you'd switch to. */
export function ThemeToggle({ className = "" }: { className?: string }) {
  const theme = useTheme();
  const next = theme === "dark" ? "light" : "dark";
  return (
    <button
      type="button"
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        setTheme(next, { x: r.left + r.width / 2, y: r.top + r.height / 2 });
      }}
      aria-label={next === "light" ? "Switch to light mode" : "Switch to dark mode"}
      title={next === "light" ? "Light mode" : "Dark mode"}
      className={`group grid h-9 w-9 place-items-center rounded-md text-asphalt-300 transition-colors hover:bg-asphalt-800 hover:text-paint ${className}`}
    >
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" className="transition-transform duration-500 ease-flag group-hover:rotate-12">
        {next === "light" ? (
          <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <circle cx="10" cy="10" r="3.6" />
            {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
              <path key={a} d="M10 1.8v2.2" transform={`rotate(${a} 10 10)`} />
            ))}
          </g>
        ) : (
          <path d="M15.6 12.6A6.6 6.6 0 0 1 7.4 4.4a6.6 6.6 0 1 0 8.2 8.2z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
        )}
      </svg>
    </button>
  );
}
