import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ROLES } from '../../shared/constants.ts';
import type { Role } from '../../shared/constants.ts';
import { api } from '../lib/api.ts';
import { Button } from '../ui/common.tsx';
import { RoleFigure } from '../ui/role-art.tsx';
import { RoleBrief, RoleCard } from './roles.tsx';
import { useStore } from './store.ts';

const fromPath = /^\/join\/([A-Za-z0-9]{6})$/.exec(location.pathname)?.[1]?.toUpperCase() ?? '';
const fromQuery = new URLSearchParams(location.search).get('squad')?.toUpperCase() ?? '';

export function Join() {
  const { goodbye, signIn } = useStore();
  const [matchCode, setMatchCode] = useState(fromPath);
  const [name, setName] = useState('');
  const [mode, setMode] = useState<'create' | 'join'>(fromQuery ? 'join' : 'create');
  const [squadName, setSquadName] = useState('');
  const [squadCode, setSquadCode] = useState(fromQuery);
  const [role, setRole] = useState<Role | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState('');
  const [found, setFound] = useState<{ name: string; taken: Role[] } | null>(null);
  const [busy, setBusy] = useState(false);

  // As soon as a squad code is complete, show which squad it is and which roles are left.
  useEffect(() => {
    setFound(null);
    if (mode !== 'join' || squadCode.trim().length !== 6) return undefined;
    let current = true;
    api<{ name: string; taken: Role[] }>('GET', `/api/squad/${encodeURIComponent(squadCode.trim())}`).then(
      (squad) => { if (current) { setFound(squad); setError(''); } },
      (e: Error) => { if (current) setError(e.message); },
    );
    return () => { current = false; };
  }, [mode, squadCode]);

  const taken = mode === 'join' ? (found?.taken ?? []) : [];
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (!role || taken.includes(role)) { setError('Choose a role that is free'); return; }
    if (!agreed) { setError('Agree to the ground rules first'); return; }
    setBusy(true);
    try {
      const { token } = await api<{ token: string }>('POST', '/api/join', {
        matchCode, name, role, squad: mode === 'create' ? { mode, name: squadName } : { mode, code: squadCode },
      });
      history.replaceState(null, '', '/');
      signIn(token);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <main className="page">
      <header className="key-art">
        <Skyline />
        <div className="crew" aria-hidden="true">{(['scout', 'gunner', 'decoder', 'medic'] as const).map((r) => <span key={r}><RoleFigure role={r} /></span>)}</div>
        <Logo />
      </header>
      {goodbye && <p className="banner">{goodbye}</p>}
      <form className="stack loose" onSubmit={(e) => void submit(e)}>
        <div className="field">
          <label htmlFor="match">Match code</label>
          <input id="match" className="code" value={matchCode} onChange={(e) => setMatchCode(e.target.value)} maxLength={6} autoCapitalize="characters" autoComplete="off" spellCheck={false} required aria-describedby="match-help" />
          <span id="match-help" className="small soft">On the poster, or from your Game Master.</span>
        </div>
        <div className="field">
          <label htmlFor="name">Your nickname</label>
          <input id="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={20} autoComplete="nickname" required aria-describedby="name-help" />
          <span id="name-help" className="small soft">Everyone can see it. A nickname is enough.</span>
        </div>

        <fieldset>
          <legend>Your squad</legend>
          <div className="switch">
            <button type="button" aria-pressed={mode === 'create'} onClick={() => setMode('create')}>Start one</button>
            <button type="button" aria-pressed={mode === 'join'} onClick={() => setMode('join')}>Join one</button>
          </div>
          {mode === 'create' ? (
            <div className="field">
              <label htmlFor="squad-name">Squad name</label>
              <input id="squad-name" value={squadName} onChange={(e) => setSquadName(e.target.value)} maxLength={20} autoComplete="off" required />
            </div>
          ) : (
            <div className="field">
              <label htmlFor="squad-code">Squad code</label>
              <input id="squad-code" className="code" value={squadCode} onChange={(e) => setSquadCode(e.target.value)} maxLength={6} autoCapitalize="characters" autoComplete="off" spellCheck={false} required />
              {found && <span className="small good">You are joining {found.name}.</span>}
            </div>
          )}
        </fieldset>

        <fieldset>
          <legend>Choose your role</legend>
          <p className="small soft">Every squad has one of each.</p>
          <div className="roles">
            {ROLES.map((r) => <RoleCard key={r} role={r} chosen={role === r} taken={taken.includes(r)} onChoose={() => setRole(r)} />)}
          </div>
          {role && <RoleBrief role={role} />}
        </fieldset>

        <section className="ground-rules">
          <h3>Ground rules</h3>
          <ul>
            <li>Walk. Running never helps: QR codes make you wait between scans, and the zone closes slowly.</li>
            <li>Stand still before you use the camera, clear of stairs, doors and roads.</li>
            <li>Stay out of areas marked “No entry”, and leave people who are working alone.</li>
            <li>Point the camera at QR codes only, never at bystanders.</li>
            <li>In a real emergency, forget the game and follow site instructions.</li>
          </ul>
          <label className="check"><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />I will play by these rules</label>
        </section>
        {error && <p className="error" role="alert">{error}</p>}
        <Button type="submit" kind="main" busy={busy}>Join the match</Button>
        <details className="small soft">
          <summary>What this game stores</summary>
          <p>Your nickname, squad, role and what happens in the match. The organiser’s server deletes it automatically after a set time, 30 days unless they changed it. Your squad can add one photo, which only your squad and the Game Master see, and any of you can remove. Other camera pictures never leave your phone. If the match uses live location, everyone in it sees your position while it runs. Only the latest spot is kept, and it is wiped when the match ends. The match record keeps which QR codes you scanned. Location is off until you turn it on.</p>
        </details>
      </form>
    </main>
  );
}

export function Logo() {
  return <h1 className="logo" aria-label="Office Shadows"><span>Office</span><span>Shadows</span></h1>;
}

/** An office park at night, with a few windows still lit. */
function Skyline() {
  const towers = [[0, 120, 70], [62, 70, 58], [112, 140, 64], [168, 50, 74], [234, 110, 60], [286, 80, 66], [344, 130, 60]] as const;
  return (
    <svg className="skyline" viewBox="0 0 400 260" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <circle cx="300" cy="62" r="40" fill="#ffe27a" />
      <path d="M200 260 60 0h70zM210 260 330 0h50z" fill="#fff" opacity=".07" />
      {towers.map(([x, y, w], t) => (
        <g key={x}><rect x={x} y={y} width={w} height={260 - y} fill={t % 2 ? '#3a2a8c' : '#2b1f73'} />
          {Array.from({ length: 15 }, (_, i) => <rect key={i} x={x + 9 + (i % 3) * ((w - 14) / 3)} y={y + 12 + Math.floor(i / 3) * 20} width={(w - 14) / 3 - 6} height="10" fill={(i * 7 + t * 5) % 4 === 0 ? '#ffd91a' : '#4a38a8'} />)}</g>
      ))}
    </svg>
  );
}
