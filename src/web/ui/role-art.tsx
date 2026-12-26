import type { ReactNode } from 'react';
import { ROLE_INFO } from '../../shared/constants.ts';
import type { Role } from '../../shared/constants.ts';

/*
 * Original artwork for the four roles. Every shape takes its colour from --role, set by the .role-* classes, so one
 * drawing works on dark cards, bright plates and in print.
 */

const line = { fill: 'none', stroke: 'currentColor', strokeWidth: 3, strokeLinecap: 'square', strokeLinejoin: 'miter' } as const;

/** Each badge has its own outline, so the roles can be told apart without colour. */
const BADGES: Record<Role, ReactNode> = {
  // A commander's crest: crown over rank bars.
  gunner: (
    <>
      <path className="badge-back" d="M32 3 58 13v22c0 13-11 22-26 27C17 57 6 48 6 35V13z" />
      <path d="M32 3 58 13v22c0 13-11 22-26 27C17 57 6 48 6 35V13z" {...line} />
      <path d="M17 35V18l8 7 7-11 7 11 8-7v17z" fill="currentColor" />
      <path d="m17 40 15 7 15-7v5l-15 7-15-7z" fill="currentColor" />
    </>
  ),
  // A radar scope with a sweep and two contacts.
  scout: (
    <>
      <circle className="badge-back" cx="32" cy="32" r="28" />
      <circle cx="32" cy="32" r="28" {...line} />
      <path d="M32 32 32 8a24 24 0 0 1 21 12.500z" fill="currentColor" opacity="0.45" />
      <path d="M32 18a14 14 0 1 0 14 14" {...line} strokeWidth="2.500" />
      <path d="M32 32V6M32 32l21-12M1 32h8M55 32h8M32 55v8" {...line} strokeWidth="2.500" />
      <circle cx="32" cy="32" r="4" fill="currentColor" />
      <circle cx="19" cy="42" r="3.500" fill="currentColor" /><circle cx="46" cy="41" r="2.500" fill="currentColor" />
    </>
  ),
  // A chip whose core is a lock between code brackets.
  decoder: (
    <>
      <path className="badge-back" d="M17 5h30l12 12v30L47 59H17L5 47V17z" />
      <path d="M17 5h30l12 12v30L47 59H17L5 47V17z" {...line} />
      <path d="M23 5v7M32 5v7M41 5v7M23 52v7M32 52v7M41 52v7" {...line} strokeWidth="2.500" />
      <path d="m19 23-8 9 8 9M45 23l8 9-8 9" {...line} strokeWidth="4" />
      <path d="M26 29v-3a6 6 0 0 1 12 0v3h3v14H23V29zm3.500 0h5v-3a2.500 2.500 0 0 0-5 0zM30.500 33v6h3v-6z" fill="currentColor" fillRule="evenodd" />
    </>
  ),
  // A field kit: a cross cut by a returning heartbeat.
  medic: (
    <>
      <path className="badge-back" d="M22 4h20v18h18v20H42v18H22V42H4V22h18z" />
      <path d="M22 4h20v18h18v20H42v18H22V42H4V22h18z" {...line} />
      <path d="M8 33h13l4-10 8 21 5-15 3 4h15" {...line} strokeWidth="4" />
    </>
  ),
};

export function RoleBadge({ role, size = 48, named = false }: { role: Role; size?: number; named?: boolean }) {
  return (
    <svg className={`role-badge role-${role}`} width={size} height={size} viewBox="0 0 64 64" role={named ? 'img' : undefined} aria-label={named ? ROLE_INFO[role].name : undefined} aria-hidden={named ? undefined : true}>
      {BADGES[role]}
    </svg>
  );
}

/* The four characters, as flat poster figures: dark shapes, one light, and the role's colour doing the talking. */
const FIGURES: Record<Role, ReactNode> = {
  gunner: (
    <>
      <path className="glow" d="M80 0 160 150H0z" />
      <path className="glow" d="M80 0 118 150H42z" />
      {/* Long coat with a high collar and rank bars. */}
      <path className="dark" d="M22 150c2-32 14-46 38-52h40c24 6 36 20 38 52z" />
      <path className="mid" d="m56 96 24 26-16 28H42zM104 96l-24 26 16 28h22z" />
      <path className="lit" d="m56 96 24 26 24-26-6-7-18 15-18-15z" />
      <path className="lit" d="M26 118h18v4H25zM24 126h20v4H23zM116 118h18l1 4h-19zM116 126h20l1 4h-21z" />
      {/* Head, cap and the headset. */}
      <path className="skin" d="M61 54h38v22c0 12-8 20-19 20s-19-8-19-20z" />
      <path className="dark" d="M52 50c0-20 10-30 28-30s28 10 28 30l-6 4H58z" />
      <path className="lit" d="M50 50h60l4 8c-20-5-48-5-68 0z" />
      <path className="lit" d="m80 27 3.500 7 7.500 1-5.500 5 1.500 8-7-4-7 4 1.500-8-5.500-5 7.500-1z" />
      <path className="dark" d="M64 64h13v5H66zM83 64h13l-2 5H83z" />
      <path className="lit" d="M98 60h7v14h-7zM101 74v10H86v-3h12v-7z" />
    </>
  ),
  scout: (
    <>
      <g className="rings"><circle cx="80" cy="66" r="34" /><circle cx="80" cy="66" r="54" /><circle cx="80" cy="66" r="74" /></g>
      <path className="glow" d="M80 66 150 8a92 92 0 0 1 12 60z" />
      <circle className="lit" cx="134" cy="40" r="4" /><circle className="lit" cx="22" cy="82" r="3" />
      {/* Deep hood and cloak. */}
      <path className="dark" d="M16 150c4-28 16-40 34-48V62c0-26 12-44 30-46 18 2 30 20 30 46v40c18 8 30 20 34 48z" />
      <path className="mid" d="M58 64c0-20 8-34 22-36 14 2 22 16 22 36v26L80 108 58 90z" />
      <path className="skin" d="M66 62h28v18c0 10-6 16-14 16s-14-6-14-16z" />
      {/* One bright visor. */}
      <path className="lit" d="M59 58h42l-3 14H86l-6-5-6 5H62z" />
      <path className="dark" d="M68 80h24v8l-12 9-12-9z" />
      <path className="lit" d="m50 104 30 24 30-24v6l-30 24-30-24z" />
      <path className="mid" d="M36 150l8-26 14 26zM124 150l-8-26-14 26z" />
    </>
  ),
  decoder: (
    <>
      <g className="code">
        <path d="M10 14h22M38 14h8M10 26h10M26 26h26M10 38h28M112 14h12M130 14h20M108 26h26M140 26h10M122 38h28M6 62h20M134 62h22M6 74h10M144 74h10M4 86h22M132 86h24" />
      </g>
      {/* Oversized hoodie. */}
      <path className="dark" d="M18 150c2-30 14-44 34-50l28 8 28-8c20 6 32 20 34 50z" />
      <path className="mid" d="M46 100c-6-12-8-24-6-38 3-24 18-38 40-38s37 14 40 38c2 14 0 26-6 38l-34 14z" />
      <path className="skin" d="M60 56h40v20c0 12-8 20-20 20s-20-8-20-20z" />
      <path className="dark" d="M57 60c0-18 8-28 23-28s23 10 23 28l-9-10-10 5-8-6-8 6z" />
      {/* Headphones and screens for eyes. */}
      <path className="lit" d="M47 58c0-22 13-35 33-35s33 13 33 35h-6c0-18-10-29-27-29S53 40 53 58zM43 56h13v24H43zM104 56h13v24h-13z" />
      <path className="lit" d="M61 60h17v13H61zM82 60h17v13H82zM78 64h4v3h-4z" />
      <path className="ink" d="m68 63-3 3.500 3 3.500M73 63v7M87 63v7M92 63l3 3.500-3 3.500" />
      <path className="lit" d="m66 122-10 9 10 9 3-3-7-6 7-6zM94 122l10 9-10 9-3-3 7-6-7-6zM83 119l4 1-10 23-4-1z" />
    </>
  ),
  medic: (
    <>
      <path className="glow" d="M60 0h40v46h46v40h-46v64H60V86H14V46h46z" />
      {/* Field jacket with kit straps. */}
      <path className="dark" d="M20 150c2-30 14-44 38-50h44c24 6 36 20 38 50z" />
      <path className="lit" d="m46 104 10-4 30 50H74zM114 104l-10-4-12 20 5 9z" />
      <path className="mid" d="M96 126h28v24H96z" />
      <path className="lit" d="M107 129h6v6h6v6h-6v6h-6v-6h-6v-6h6z" />
      <path className="skin" d="M61 52h38v24c0 12-8 20-19 20s-19-8-19-20z" />
      {/* Hair tied up, goggles pushed back, mask on. */}
      <path className="dark" d="M55 58c-2-24 8-37 25-37s27 13 25 37l-7-12H62z" />
      <circle className="dark" cx="80" cy="16" r="9" />
      <path className="lit" d="M55 40h50v11H55z" /><path className="ink" d="M62 45.500h14M84 45.500h14" />
      <path className="dark" d="M66 62h10v4H66zM84 62h10v4H84z" />
      <path className="lit" d="M61 73c12-5 26-5 38 0v8c-3 10-10 15-19 15s-16-5-19-15z" />
      <path className="ink" d="M66 83h7l3-5 5 10 3-5h10" />
    </>
  ),
};

export function RoleFigure({ role }: { role: Role }) {
  return <svg className={`role-figure role-${role}`} viewBox="0 0 160 150" preserveAspectRatio="xMidYMin slice" aria-hidden="true">{FIGURES[role]}</svg>;
}
