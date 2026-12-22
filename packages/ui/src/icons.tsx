// Icônes au trait (24 × 24, trait 1,8), dessinées pour NOCTIS d'après le style des maquettes G2/G3.
// Toujours accompagnées d'un texte : une icône seule n'exprime jamais un état (accessibilité).
import type { SVGProps } from 'react';

const PATHS = {
  eye: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  eyeOff:
    'M3 3l18 18 M10.6 5.1A10.6 10.6 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.2 M6.6 6.6A17 17 0 0 0 2 12s3.6 7 10 7a9.8 9.8 0 0 0 5.4-1.6 M9.9 9.9a3 3 0 0 0 4.2 4.2',
  lock: 'M6 11h12v10H6z M8.5 11V7.5a3.5 3.5 0 0 1 7 0V11 M12 15v2.5',
  unlock: 'M6 11h12v10H6z M8.5 11V7.5a3.5 3.5 0 0 1 6.8-1.2 M12 15v2.5',
  phone:
    'M5 3.5h3l1.6 4.2-2.1 1.4a11 11 0 0 0 5.4 5.4l1.4-2.1L18.5 14v3a2 2 0 0 1-2 2A13.5 13.5 0 0 1 3 5.5a2 2 0 0 1 2-2Z',
  smartphone:
    'M7.5 2.5h9a1.5 1.5 0 0 1 1.5 1.5v16a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 20V4a1.5 1.5 0 0 1 1.5-1.5Z M10.5 18.5h3',
  laptop: 'M4.5 5.5h15v10h-15z M2 18.5h20',
  shield: 'M12 2.8 4.5 5.6v5.6c0 4.7 3.2 8.3 7.5 10 4.3-1.7 7.5-5.3 7.5-10V5.6Z',
  shieldCheck:
    'M12 2.8 4.5 5.6v5.6c0 4.7 3.2 8.3 7.5 10 4.3-1.7 7.5-5.3 7.5-10V5.6Z M8.6 12l2.4 2.4 4.6-4.8',
  // Maquettes d'accès Nuit Indigo 13–16 (hors ligne, abonnement, maintenance, accès refusé).
  shieldAlert:
    'M12 2.8 4.5 5.6v5.6c0 4.7 3.2 8.3 7.5 10 4.3-1.7 7.5-5.3 7.5-10V5.6Z M12 8v4.5 M12 15.6v.1',
  wrench:
    'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9Z',
  calendarClock:
    'M20 10V6.5A1.5 1.5 0 0 0 18.5 5h-13A1.5 1.5 0 0 0 4 6.5v13A1.5 1.5 0 0 0 5.5 21H10 M8 3v4 M16 3v4 M4 10h16 M16.5 22a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Z M16.5 15.5v2l1.3 1',
  drive:
    'M3 13.5 6 6h12l3 7.5 M3 13.5h18v5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5Z M7 16.8h.1 M10 16.8h.1',
  check: 'M4.5 12.5l4.5 4.5L19.5 6.5',
  checkCircle: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z M8 12.2l2.8 2.8L16 9.6',
  alert: 'M12 3.2 1.9 20.5h20.2Z M12 9.5v5 M12 17.4v.1',
  alertCircle: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z M12 7.5v5.5 M12 16.4v.1',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z M12 11v5.5 M12 7.6v.1',
  x: 'M6 6l12 12 M18 6 6 18',
  backspace: 'M8.5 5h12v14h-12L2.5 12Z M11.5 9.5l5 5 M16.5 9.5l-5 5',
  arrowRight: 'M4 12h15.5 M13.5 6l6 6-6 6',
  arrowLeft: 'M20 12H4.5 M10.5 6l-6 6 6 6',
  chevronDown: 'M6 9.5l6 6 6-6',
  chevronUp: 'M6 14.5l6-6 6 6',
  chevronRight: 'M9.5 6l6 6-6 6',
  headset:
    'M4 14v-2a8 8 0 0 1 16 0v2 M4 14h3v6H5.5A1.5 1.5 0 0 1 4 18.5Z M20 14h-3v6h1.5a1.5 1.5 0 0 0 1.5-1.5Z',
  logout: 'M14.5 4.5h-9v15h9 M10 12h11 M17 8l4 4-4 4',
  cloudOff:
    'M3 3l18 18 M8.2 6.4A6 6 0 0 1 17.6 10 4.2 4.2 0 0 1 20 17.2 M17 18H7a4.5 4.5 0 0 1-1.7-8.7',
  cloud: 'M7 18a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 17.6 10 4 4 0 0 1 17 18Z',
  cloudUp: 'M7 18a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 17.6 10 4 4 0 0 1 17 18 M12 11v8 M9 14l3-3 3 3',
  wifiOff:
    'M3 3l18 18 M8.5 16.3a5 5 0 0 1 7 0 M5 12.6a10 10 0 0 1 5-2.5 M14.2 10.2a10 10 0 0 1 4.8 2.4 M1.8 9a14.6 14.6 0 0 1 4-2.6 M10.6 5.6A15 15 0 0 1 22.2 9 M12 20v.1',
  user: 'M12 12a4.2 4.2 0 1 0 0-8.4 4.2 4.2 0 0 0 0 8.4Z M4 20.5a8 8 0 0 1 16 0',
  userSwap:
    'M8 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z M2 20a6 6 0 0 1 10.5-4 M14 6.5h7 M18.5 4l2.5 2.5L18.5 9 M21 15.5h-7 M16.5 13 14 15.5l2.5 2.5',
  users:
    'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z M2 21a7 7 0 0 1 14 0 M16 3.3a4 4 0 0 1 0 7.4 M18.5 14.5A7 7 0 0 1 22 21',
  home: 'M3.5 10.5 12 3.5l8.5 7V20h-6v-6h-5v6h-6Z',
  receipt: 'M5.5 2.5h13v19l-2.2-1.5-2.1 1.5-2.2-1.5-2.2 1.5-2.1-1.5-2.2 1.5Z M9 8h6 M9 12h6',
  box: 'M12 2.8 20.5 7.4v9.2L12 21.2 3.5 16.6V7.4Z M3.5 7.4 12 12l8.5-4.6 M12 12v9.2',
  more: 'M5 12h.1 M12 12h.1 M19 12h.1',
  menu: 'M3.5 6.5h17 M3.5 12h17 M3.5 17.5h17',
  bell: 'M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2H4.5Z M10 21h4',
  key: 'M14.5 13.5a5 5 0 1 0-4.6-3L3 17.4V21h3.5v-2.2h2.2v-2.2h2.2l1.1-1.1a5 5 0 0 0 2.5-2 M16.5 7.6v.1',
  refresh:
    'M20 11a8 8 0 0 0-14.3-4.8L3.5 8.5 M3.5 3.5v5h5 M4 13a8 8 0 0 0 14.3 4.8l2.2-2.3 M20.5 20.5v-5h-5',
  swap: 'M4 8.5h15 M15.5 5 19 8.5 15.5 12 M20 15.5H5 M8.5 12 5 15.5 8.5 19',
  qr: 'M3.5 3.5h7v7h-7z M13.5 3.5h7v7h-7z M3.5 13.5h7v7h-7z M13.5 13.5h3v3h-3z M19.5 13.5h1v1 M13.5 19.5h1v1 M17.5 17.5h3v3h-3z M6.2 6.2h1.6v1.6H6.2z M16.2 6.2h1.6v1.6h-1.6z M6.2 16.2h1.6v1.6H6.2z',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z M12 7v5l3.5 2',
  building:
    'M4 21V5.5L12 3v18 M12 8.5l8 2.5V21 M2.5 21h19 M7 8.5h2 M7 12h2 M7 15.5h2 M15 13.5h2 M15 17h2',
  settings:
    'M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z M10.3 2.8h3.4l.5 2.4 1.7 1 2.3-.8 1.7 2.9-1.8 1.6v2l1.8 1.6-1.7 2.9-2.3-.8-1.7 1-.5 2.4h-3.4l-.5-2.4-1.7-1-2.3.8-1.7-2.9 1.8-1.6v-2L3.4 8.3l1.7-2.9 2.3.8 1.7-1Z',
  grid: 'M3.5 3.5h7v7h-7z M13.5 3.5h7v7h-7z M3.5 13.5h7v7h-7z M13.5 13.5h7v7h-7z',
  palette:
    'M12 21a9 9 0 1 1 9-9c0 2.5-2 3.5-3.5 3.5H15a2 2 0 0 0-1.4 3.4A1.3 1.3 0 0 1 12.7 21Z M7.5 11.5v.1 M10 7.5v.1 M14.5 7.5v.1 M17 11v.1',
  sparkle: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8Z',
  send: 'M21 3 10.5 13.5 M21 3l-6.5 18-4-7.5L3 9.5Z',
  hourglass: 'M6.5 3h11 M6.5 21h11 M7.5 3c0 5 9 5 9 9s-9 4-9 9 M16.5 3c0 5-9 5-9 9',
  download: 'M12 3.5v12 M7 10.5l5 5 5-5 M4 20.5h16',
  // Lot 1, d'après les maquettes 064, 088, 089, 091, 096, 098 et 099.
  cart: 'M2.5 3.5h2.8l2.3 11h11l2-7.5H6.4 M9.5 19.2v.1 M17 19.2v.1',
  bolt: 'M13.5 2.5 4.5 13.5H11l-1.5 8 9-11.5H12.5Z',
  crown: 'M3.5 8l4.5 4 4-6.5 4 6.5 4.5-4-1.8 10H5.3Z M5.5 20.5h13',
  table: 'M3 7.5h18 M5 7.5 3.5 17 M19 7.5l1.5 9.5 M12 7.5V17 M8.5 17h7 M3 11h3 M18 11h3',
  register:
    'M5 10.5h14l1.5 9.5h-17Z M7 10.5V5.5h7v5 M9 3.5h3 M7.5 13.5h1 M11.5 13.5h1 M15.5 13.5h1 M7.5 16.5h9',
  wallet:
    'M3.5 7.5h15.5a1.5 1.5 0 0 1 1.5 1.5v10a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19Z M3.5 7.5l11-4 1.3 4 M20.5 12.5h-4a1.5 1.5 0 0 0 0 3h4',
  plus: 'M12 5v14 M5 12h14',
  minus: 'M5 12h14',
  search: 'M10.5 18a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15Z M16 16l5 5',
  standing:
    'M12 6.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z M9 21v-6.5H7.5V10a1.5 1.5 0 0 1 1.5-1.5h6a1.5 1.5 0 0 1 1.5 1.5v4.5H15V21 M12 14.5V21',
  bottle:
    'M10 2.5h4 M10.5 2.5v4.2L8.5 10v10a1.5 1.5 0 0 0 1.5 1.5h4a1.5 1.5 0 0 0 1.5-1.5V10l-2-3.3V2.5 M8.5 13h7',
  pencil: 'M4 20l1-4.5L15.5 5a2 2 0 0 1 3 3L8 18.5Z M13.5 7l3 3',
  clipboard: 'M7.5 4.5H5.5v17h13v-17h-2 M8.5 3h7v3h-7z M8.5 11h7 M8.5 14.5h7 M8.5 18h4',
  coins:
    'M12 9c4.1 0 7.5-1.3 7.5-3S16.1 3 12 3 4.5 4.3 4.5 6 7.9 9 12 9Z M4.5 6v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3V6 M4.5 12v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-6',
  expand: 'M4 9V4h5 M20 9V4h-5 M4 15v5h5 M20 15v5h-5',
} as const;

export type IconName = keyof typeof PATHS;

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'name'> {
  name: IconName;
  size?: number;
  /** Texte lu par les lecteurs d'écran ; sans lui, l'icône est décorative. */
  label?: string;
}

export function Icon({ name, size = 24, label, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
      {...rest}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

export const ICON_NAMES = Object.keys(PATHS) as IconName[];
