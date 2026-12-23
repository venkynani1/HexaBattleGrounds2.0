import type { ReactNode } from 'react';
import type { MissionType } from '../../shared/constants.ts';

/* One emblem for each kind of challenge, on a 48-unit grid. */
const ART: Record<MissionType, ReactNode> = {
  laser: <><path d="M4 12h22M26 12v24M26 36h18" fill="none" stroke="#ff4d6d" strokeWidth="4" /><path d="m18 20 16-16M18 28l16 16" stroke="#fff" strokeWidth="5" /><circle cx="6" cy="12" r="5" fill="#ff4d6d" /></>,
  breaker: <><path d="M12 21v-6a12 12 0 0 1 24 0v6h5v24H7V21zm6 0h12v-6a6 6 0 0 0-12 0z" fill="#c4b5ff" fillRule="evenodd" /><path d="M14 30h4v6h-4zM22 30h4v6h-4zM30 30h4v6h-4z" fill="#171c3d" /></>,
  cages: <><path d="M5 5h38v38H5z" fill="#3b7bff" /><path d="M5 24h38M24 5v38" stroke="#fff" strokeWidth="2.5" opacity=".5" /><path d="M5 5h38v19H24v19H5z" fill="none" stroke="#ffd91a" strokeWidth="4" /><path d="M10 14h9M14.500 9.500v9M30 12l7 7M37 12l-7 7M29 34h9" stroke="#fff" strokeWidth="3.500" /></>,
  mines: <><path d="M24 5v8M24 35v8M5 24h8M35 24h8M11 11l6 6M31 31l6 6M37 11l-6 6M17 31l-6 6" stroke="#ff4d6d" strokeWidth="4" /><circle cx="24" cy="24" r="13" fill="#ff4d6d" /><circle cx="19.500" cy="19.500" r="3.500" fill="#fff" /></>,
  blueprint: <><path d="M4 4h40v40H4z" fill="#1d4fb8" /><path d="M9 9h9v9H9zM19.500 9h9v9h-9zM30 19.500h9v9h-9zM9 30h9v9H9zM19.500 30h9v9h-9zM19.500 19.500h9v9h-9z" fill="#bfe0ff" /></>,
  guards: <><path d="M24 5a8 8 0 0 1 8 8v2h3v4H13v-4h3v-2a8 8 0 0 1 8-8ZM17 21h14a7 7 0 0 1-14 0ZM8 43c0-9 7-13 16-13s16 4 16 13z" fill="#4db8ff" /><path d="m24 32 2 4 4 .500-3 3 .700 4-3.700-2-3.700 2 .700-4-3-3 4-.500z" fill="#ffd91a" /></>,
  rotor: <><circle cx="24" cy="24" r="20" fill="#c4b5ff" /><circle cx="24" cy="24" r="12" fill="#3b2fa0" /><path d="M24 4v7M24 37v7M4 24h7M37 24h7M10 10l5 5M33 33l5 5M38 10l-5 5M15 33l-5 5" stroke="#3b2fa0" strokeWidth="3" /><path d="m18 31 6-15 6 15M20.500 26h7" fill="none" stroke="#fff" strokeWidth="3.500" /></>,
  gates: <><path d="M3 15h10M3 33h10M34 24h11" stroke="#fff" strokeWidth="4" /><path d="M11 7h9a17 17 0 0 1 0 34h-9z" fill="#ffb52e" /><circle cx="43" cy="24" r="4.500" fill="#3dfcb0" /></>,
  liars: <><path d="M5 6h26v20H18l-7 8v-8H5z" fill="#ff9f43" /><path d="M20 19h23v18h-5v7l-7-7H20z" fill="#fff" /><path d="m27 24 9 9M36 24l-9 9" stroke="#c9143c" strokeWidth="4" /></>,
  getaway: <><path d="M4 42V30h14V18h12V6h14" fill="none" stroke="#fff" strokeWidth="4" strokeDasharray="5 4" /><path d="M24 40v-7l5-9h11l5 9v7h-4a4 4 0 0 1-8 0h-1a4 4 0 0 1-8 0zM30.500 27l-3 6h13l-3-6z" fill="#ff4d6d" fillRule="evenodd" /><circle cx="42" cy="7" r="5" fill="#3dfcb0" /></>,
  relay: <><path d="M10 38C10 20 38 30 38 12" fill="none" stroke="#fff" strokeWidth="4" strokeDasharray="6 4" /><circle cx="10" cy="38" r="6" fill="#3dfcb0" /><circle cx="38" cy="11" r="6" fill="#ff4d6d" /></>,
  question: <path d="M13 16a11 11 0 1 1 16 10c-3 1.600-3 3-3 6h-6c0-6 1-8.500 5-10.700A5 5 0 1 0 19 16zM19.500 36h7v7h-7z" fill="#ffd91a" />,
};
export function MissionArt({ type }: { type: MissionType }) {
  return <svg className="mission-art" viewBox="0 0 48 48" aria-hidden="true">{ART[type]}</svg>;
}
