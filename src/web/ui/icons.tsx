import type { ReactNode } from 'react';
import type { ItemKind, Role } from '../../shared/constants.ts';

/* Solid pictograms on a 24-unit grid, drawn in the manner of building signs. */
const PATHS = {
  aim: <path d="M12 1v5M12 18v5M1 12h5M18 12h5M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm0 5.2a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6Z" fill="none" stroke="currentColor" strokeWidth="2.4" />,
  eye: <><path d="M12 5C6.500 5 2.600 9 1 12c1.600 3 5.500 7 11 7s9.400-4 11-7c-1.600-3-5.500-7-11-7Z" fill="none" stroke="currentColor" strokeWidth="2.400" /><circle cx="12" cy="12" r="3.400" /></>,
  /* The small form of each role's badge. ui/role-art.tsx has the full one. */
  gunner: <path d="M2 15V4l5.500 4.500L12 2l4.500 6.500L22 4v11zM2 17.500h20V22H2z" />,
  scout: <><path d="M12 1.500A10.500 10.500 0 1 0 22.500 12M12 6.700A5.300 5.300 0 1 0 17.300 12" fill="none" stroke="currentColor" strokeWidth="2.400" /><path d="M12 12 21.500 4.500 19 2z" stroke="currentColor" strokeWidth="1.600" /><circle cx="12" cy="12" r="2.200" /></>,
  decoder: <><path d="M7.500 5 1.500 12l6 7M16.500 5l6 7-6 7" fill="none" stroke="currentColor" strokeWidth="2.800" /><path d="M9.500 11V9.500a2.500 2.500 0 0 1 5 0V11h1v5.500h-7V11zm1.600 0h1.800V9.500a.9.9 0 0 0-1.800 0z" fillRule="evenodd" /></>,
  medic: <path d="M8.500 1.500h7v7h7v2.500h-5l-2-2.500-3 6.500-3-6-1.500 2H1.500V8.500h7zM1.500 13.500h7.500l3.300 6.500 3.500-7.500 1 1h5.700v2h-7v7h-7v-7h-7z" fillRule="evenodd" />,
  scan: <path d="M2 2h7v3H5v4H2zM15 2h7v7h-3V5h-4zM2 15h3v4h4v3H2zM19 15h3v7h-7v-3h4zM8 8h3v3H8zM13 8h3v3h-3zM8 13h3v3H8zM13 13h3v3h-3z" />,
  map: <path d="M9 3 2 6v15l7-3 6 3 7-3V3l-7 3zM9.900 5.700l4.200 2.100v10.500l-4.200-2.100z" fillRule="evenodd" />,
  mission: <path d="M5 2h11l4 4v16H5zM8 9v2h9V9zM8 13v2h9v-2zM8 17v2h6v-2z" fillRule="evenodd" />,
  squad: <><circle cx="8" cy="7" r="4" /><circle cx="17.500" cy="8.500" r="3" /><path d="M0 21c0-5 3.500-8 8-8s8 3 8 8zM17.500 21H24c0-4.500-2.500-7.500-6.500-7.500-.8 0-1.500.1-2.100.3 1.500 1.700 2.100 4 2.100 7.200z" /></>,
  rank: <path d="M9 3h6v19H9zM1 11h6v11H1zM17 8h6v14h-6z" />,
  badge: <path d="M4 6h5V2h6v4h5v16H4zM12 9.500a2.700 2.700 0 1 0 0 5.400 2.700 2.700 0 0 0 0-5.400ZM7 19.500h10c0-2.400-2-3.700-5-3.700s-5 1.300-5 3.700Z" fillRule="evenodd" />,
  close: <path d="m4.200 2.100 7.800 7.800 7.800-7.800 2.100 2.100-7.800 7.800 7.800 7.800-2.100 2.100-7.800-7.800-7.800 7.800-2.100-2.100L9.900 12 2.100 4.200z" />,
  back: <path d="M12 2 2 12l10 10 2.300-2.300L8.200 13.600H22v-3.200H8.200l6.100-6.100z" />,
  sound: <path d="M2 8h5l6-5v18l-6-5H2zM16 7.500c2.500 1.500 2.500 7.500 0 9M18.500 4c5 3 5 13 0 16" stroke="currentColor" strokeWidth="2" />,
  muted: <path d="M2 8h5l6-5v18l-6-5H2zM16 9l6 6M22 9l-6 6" stroke="currentColor" strokeWidth="2.400" />,
  clock: <path d="M12 1a11 11 0 1 0 0 22 11 11 0 0 0 0-22Zm0 3a8 8 0 1 1 0 16 8 8 0 0 1 0-16ZM10.500 6.500h3v5l3.500 3.500-2 2-4.500-4.500z" fillRule="evenodd" />,
  locate: <path d="M12 0v5M12 19v5M0 12h5M19 12h5M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14Z" fill="none" stroke="currentColor" strokeWidth="2.600" />,
  flip: <path d="M4 9a8 8 0 0 1 14.500-2.500M20 15A8 8 0 0 1 5.500 17.500M19 1.500V7h-5.500M5 22.500V17h5.500" fill="none" stroke="currentColor" strokeWidth="2.600" />,
  camera: <path d="M8 4h8l1.500 3H22v14H2V7h4.500zM12 9a5 5 0 1 0 0 10 5 5 0 0 0 0-10Zm0 2.400a2.600 2.600 0 1 1 0 5.200 2.600 2.600 0 0 1 0-5.200Z" fillRule="evenodd" />,
  star: <path d="m12 1 3.300 7 7.700 1-5.600 5.300 1.400 7.700-6.800-3.700L5.200 22l1.400-7.700L1 9l7.700-1z" />,
  warning: <path d="M12 1 24 22H0zM10.500 8v7h3V8zM10.500 16.500v3h3v-3z" fillRule="evenodd" />,
  torch: <path d="M6 2h12v4l-3 4v12H9V10L6 6zM11 12h2v3h-2z" fillRule="evenodd" />,
  lock: <path d="M6 10V7a6 6 0 0 1 12 0v3h2v12H4V10zm3 0h6V7a3 3 0 0 0-6 0z" fillRule="evenodd" />,
  check: <path d="m9.500 19.500-8-8L4 9l5.500 5.500L20 4l2.500 2.500z" />,
  drop: <path d="M12 1c6 0 10 4 10 9H2c0-5 4-9 10-9ZM3.500 11h3L9 16h6l2.500-5h3L17 17v6H7v-6z" />,
  medkit: <path d="M8 6V3h8v3h6v15H2V6zM10.500 6h3V5h-3zM10.500 9v3h-3v3h3v3h3v-3h3v-3h-3V9z" fillRule="evenodd" />,
  ammo: <path d="M2 9c0-3 1.500-5 2.500-7C5.500 4 7 6 7 9v13H2zM9.500 9c0-3 1.500-5 2.500-7 1 2 2.500 4 2.500 7v13h-5zM17 9c0-3 1.500-5 2.500-7 1 2 2.500 4 2.500 7v13h-5z" />,
  shield: <path d="m12 1 9 3v8c0 5.500-3.800 9-9 11-5.200-2-9-5.500-9-11V4z" />,
  pulse: <path d="M1 13h5l2.500-8 4.500 15 3-9 1.500 2H23" fill="none" stroke="currentColor" strokeWidth="2.600" />,
  cipherkey: <path d="M7 6a6 6 0 1 0 5.700 7.900H16V18h3v-4.100h1.500V18h3v-7.100H12.700A6 6 0 0 0 7 6Zm0 3.500a2.500 2.500 0 1 1 0 5 2.500 2.500 0 0 1 0-5Z" fillRule="evenodd" />,
} satisfies Record<Role | ItemKind, ReactNode> & Record<string, ReactNode>;

export type IconName = keyof typeof PATHS;

/** Decorative by default. Pass a label when the icon stands alone. */
export function Icon({ name, size = 20, label }: { name: IconName; size?: number; label?: string }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="currentColor" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      {PATHS[name]}
    </svg>
  );
}
