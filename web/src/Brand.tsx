import type { ReactNode } from "react";

/** The logo: a C closed by a gold dot. The same ring is the assistant's avatar and the goal ring on the dashboard. */
export const Ring = ({ className = "" }: { className?: string }) => (
  <svg className={`ring ${className}`} viewBox="0 0 32 32" aria-hidden="true">
    <circle cx="16" cy="16" r="11" fill="none" stroke="currentColor" strokeWidth="5.5" strokeLinecap="round" strokeDasharray="48.5 20.62" transform="rotate(54 16 16)" />
    <circle cx="27" cy="16" r="3.6" fill="#FFB82E" />
  </svg>
);
export const Mark = () => <span className="mark"><Ring /><span>Connected University</span></span>;

const PATHS = {
  webinar: <><rect x="3" y="6" width="12" height="12" rx="3" /><path d="M15 11l6-3.5v9L15 13" /></>,
  session: <path d="M20 11.5a7.5 7.5 0 0 1-11 6.6L4 19.5l1.4-4.6A7.5 7.5 0 1 1 20 11.5z" />,
  event: <><rect x="4" y="5" width="16" height="15" rx="3.5" /><path d="M4 10h16M8.5 3v4M15.5 3v4" /></>,
  tour: <><path d="M12 21s7-6 7-11.2A7 7 0 0 0 5 9.8C5 15 12 21 12 21z" /><circle cx="12" cy="10" r="2.5" /></>,
  class: <><path d="M2.5 9.5L12 5l9.5 4.5L12 14z" /><path d="M6.5 11.7V16c1.5 1.6 3.3 2.3 5.5 2.3s4-.7 5.5-2.3v-4.3" /></>,
  brochure: <><path d="M12 7c-2-1.6-4.5-2-8-2v13c3.5 0 6 .4 8 2 2-1.6 4.5-2 8-2V5c-3.5 0-6 .4-8 2z" /><path d="M12 7v13" /></>,
  gift: <><rect x="4" y="9" width="16" height="11" rx="2.5" /><path d="M4 13h16M12 9v11M12 9C9 9 7 7.5 7.5 5.5S11 4 12 9c1-5 4-5.5 4.500-3.500S15 9 12 9z" /></>,
  send: <path d="M12 19V5M6 11l6-6 6 6" />,
  menu: <path d="M4 8h16M4 16h16" />,
  check: <path d="M5 12.5l4.500 4.500L19 7.500" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  plus: <path d="M12 5v14M5 12h14" />,
  up: <path d="M6 14l6-6 6 6" />,
  down: <path d="M6 10l6 6 6-6" />,
  pause: <path d="M9 6v12M15 6v12" />,
  play: <path d="M8 5.5l10 6.500-10 6.500z" />,
} satisfies Record<string, ReactNode>;
export type IconName = keyof typeof PATHS;
export const Icon = ({ name }: { name: IconName }) => <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">{PATHS[name]}</svg>;
