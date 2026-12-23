import { ROLE_INFO, ROLES } from '../../shared/constants.ts';
import type { Role } from '../../shared/constants.ts';
import type { MemberView } from '../../shared/protocol.ts';
import { Button } from '../ui/common.tsx';
import { RoleBadge, RoleFigure } from '../ui/role-art.tsx';

export function RoleCard({ role, chosen, taken, onChoose }: { role: Role; chosen: boolean; taken: boolean; onChoose: () => void }) {
  const info = ROLE_INFO[role];
  return (
    <label className={`role-card role-${role}`}>
      <input type="radio" name="role" value={role} checked={chosen} disabled={taken} onChange={onChoose} />
      <span className="card-art"><RoleFigure role={role} /><RoleBadge role={role} size={44} /></span>
      <span className="card-state">{taken ? 'Taken' : chosen ? 'Yours' : 'Free'}</span>
      <span className="card-text"><strong>{info.name}</strong><span className="small">{info.category}</span></span>
    </label>
  );
}

/** What the chosen role is for, shown under the four cards. */
export function RoleBrief({ role }: { role: Role }) {
  const info = ROLE_INFO[role];
  return (
    <section className={`role-brief role-${role}`} aria-live="polite">
      <p className="card-line">{info.line}</p>
      <ul className="card-duties">{info.duties.map((d) => <li key={d}>{d}</li>)}</ul>
      <p className="card-abilities">{info.abilities.map((a) => <span key={a}>{a}</span>)}</p>
    </section>
  );
}

/** The four players side by side, always in the same order. */
export function Formation({ members, me, onSwitch }: { members: MemberView[]; me: string; onSwitch?: (role: Role) => unknown }) {
  return (
    <ul className="formation">
      {ROLES.map((r) => {
        const m = members.find((x) => x.role === r);
        return (
          <li key={r} className={`role-${r} ${m ? '' : 'empty'} ${m?.id === me ? 'me' : ''}`}>
            <span className="card-art"><RoleFigure role={r} /><RoleBadge role={r} size={34} /></span>
            <span className="role-name">{ROLE_INFO[r].name}</span>
            <strong>{m ? m.name : 'Open'}{m?.id === me && ' (you)'}</strong>
            {onSwitch && (m ? <span className={`small ${m.ready ? 'good' : 'soft'}`}>{!m.online ? 'Offline' : m.ready ? 'Ready' : 'Not ready'}</span>
              : <Button kind="quiet" className="small" onClick={() => onSwitch(r)}>Switch to this</Button>)}
          </li>
        );
      })}
    </ul>
  );
}
