import type { ReactNode } from 'react';
import type { MissionType } from '../../shared/constants.ts';

/* One emblem for each kind of challenge, on a 48-unit grid. */
const ART: Record<MissionType, ReactNode> = {
  laser: <><path d="M4 12h22M26 12v24M26 36h18" fill="none" stroke="#ff4d6d" strokeWidth="4" /><path d="m18 20 16-16M18 28l16 16" stroke="#fff" strokeWidth="5" /><circle cx="6" cy="12" r="5" fill="#ff4d6d" /></>,
  circuit: <><path d="M4 24h14M30 24h14M24 4v10M24 34v10" stroke="#ffd91a" strokeWidth="5" /><path d="M27 10 14 27h8l-3 12 15-18h-9z" fill="#ffd91a" /></>,
  lights: <><path d="M24 5a13 13 0 0 0-7 24v5h14v-5a13 13 0 0 0-7-24Z" fill="#ffd91a" /><path d="M17 37h14v4H17zM20 43h8v3h-8z" fill="#fff" /><path d="M6 40 42 6" stroke="#ff4d6d" strokeWidth="5" /></>,
  breaker: <><path d="M12 21v-6a12 12 0 0 1 24 0v6h5v24H7V21zm6 0h12v-6a6 6 0 0 0-12 0z" fill="#c4b5ff" fillRule="evenodd" /><path d="M14 30h4v6h-4zM22 30h4v6h-4zM30 30h4v6h-4z" fill="#171c3d" /></>,
  echo: <path d="M4 24h4M12 16v16M19 8v32M26 14v20M33 5v38M40 18v12" stroke="#3dfcb0" strokeWidth="5" />,
  cameras: <><path d="M5 9h28l9 8-6 11H11z" fill="#4db8ff" /><circle cx="15" cy="18" r="5" fill="#171c3d" /><path d="M20 28v8h-9v6h16V28z" fill="#fff" /><path d="m36 28 9 4M33 32l6 9" stroke="#ff4d6d" strokeWidth="3" /></>,
  lineup: <><circle cx="10" cy="16" r="6" fill="#ff9f43" /><path d="M2 42V28q8-6 16 0v14z" fill="#ff9f43" /><circle cx="38" cy="16" r="6" fill="#4db8ff" /><path d="M30 42V28q8-6 16 0v14z" fill="#4db8ff" /><circle cx="24" cy="12" r="7" fill="#fff" /><path d="M14 44V26q10-8 20 0v18z" fill="#fff" /></>,
  display: <><path d="M14 4h20l-4 5H18zM36 6v16l-5-4v-8zM14 44h20l-4-5H18zM12 26v16l5-4v-8zM15 24l4-3h10l4 3-4 3H19z" fill="#3dfcb0" /><path d="M12 6v16l5-4v-8zM36 26v16l-5-4v-8z" fill="#fff" opacity=".25" /></>,
  relay: <><path d="M10 38C10 20 38 30 38 12" fill="none" stroke="#fff" strokeWidth="4" strokeDasharray="6 4" /><circle cx="10" cy="38" r="6" fill="#3dfcb0" /><circle cx="38" cy="11" r="6" fill="#ff4d6d" /></>,
  question: <path d="M13 16a11 11 0 1 1 16 10c-3 1.600-3 3-3 6h-6c0-6 1-8.500 5-10.700A5 5 0 1 0 19 16zM19.500 36h7v7h-7z" fill="#ffd91a" />,
};
export function MissionArt({ type }: { type: MissionType }) {
  return <svg className="mission-art" viewBox="0 0 48 48" aria-hidden="true">{ART[type]}</svg>;
}
