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
      <span className="card-text">
        <span className="row apart"><span className="small soft">{info.category}</span><span className="card-state">{taken ? 'Taken' : chosen ? 'Yours' : 'Available'}</span></span>
        <strong>{info.name}</strong>
        <span className="card-line">{info.line}</span>
        <span className="card-duties">{info.duties.map((d) => <span key={d}>{d}</span>)}</span>
        <span className="card-abilities">{info.abilities.map((a) => <span key={a}>{a}</span>)}</span>
      </span>
    </label>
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
