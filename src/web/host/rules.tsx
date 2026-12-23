import { useState } from 'react';
import { defaultConfig, practiceConfig } from '../../shared/config.ts';
import type { GameConfig } from '../../shared/config.ts';
import type { HostView } from '../../shared/protocol.ts';
import { Button } from '../ui/common.tsx';
import { command } from './store.ts';

type NumberKey = { [K in keyof GameConfig]: GameConfig[K] extends number ? K : never }[keyof GameConfig];
const GROUPS: { title: string; fields: [NumberKey, string][] }[] = [
  { title: 'Camera shooter', fields: [['ammo', 'Rounds in a magazine'], ['damage', 'Damage per hit'], ['fireCooldownSec', 'Seconds between shots'], ['reloadSec', 'Reload seconds'], ['badgeRotationSec', 'Seconds a live badge lasts']] },
  { title: 'Health and recovery', fields: [['maxHp', 'Full health'], ['failDamage', 'Health the squad loses when a challenge fails'], ['wrongDamage', 'Health lost for a wrong answer'], ['recoverySec', 'Knockout seconds'], ['recoveryHp', 'Health on return'], ['protectionSec', 'Protected seconds on return'], ['healAmount', 'The Clutch heals up to'], ['healCooldownSec', 'Seconds between heals'], ['reviveCooldownSec', 'Seconds between revives'], ['supportHeal', 'Recovery mission heals each'], ['supportCooldownSec', 'Seconds between recovery missions']] },
  { title: 'Live location game', fields: [['passQrs', 'QR codes to solve for the pass'], ['zoneRadiusM', 'Metres the zone reaches at the start'], ['zoneDamage', 'Health lost outside the zone'], ['zoneEverySec', 'Seconds between losses'], ['zoneGraceSec', 'Seconds before the first loss'], ['gatherSec', 'Seconds to scan passes before the final']] },
  { title: 'Stations', fields: [['challengeCooldownSec', 'Cooldown seconds between challenges at one QR code'], ['presenceSec', 'Seconds a check-in lasts'], ['minTravelSec', 'Minimum seconds between stations']] },
  { title: 'Finale and events', fields: [['ringWarningSec', 'Seconds of warning before a closure'], ['finalePercent', 'Finale starts at % of play'], ['finaleMinPresent', 'People needed at the Core'], ['syncWindowSec', 'Seconds to synchronise'], ['overrideCooldownSec', 'Seconds between lock overrides'], ['eventEverySec', 'Seconds between surprise events'], ['eventLengthSec', 'Seconds an event lasts'], ['supplyClaims', 'Squads per supply drop']] },
];
const POINTS: [keyof GameConfig['points'], string][] = [
  ['deployment', 'Each player deployed on time'], ['checkIn', 'Squad’s first visit to a station'], ['knockout', 'Knockout'], ['supply', 'Supply drop'],
  ['broadcast', 'Open broadcast'], ['hint', 'Cost of a hint'], ['coreFirst', 'First to capture the Core'], ['coreStep', 'Less for each later squad'], ['coreMinimum', 'Least for capturing the Core'],
];

export function Rules({ view }: { view: HostView }) {
  const [config, setConfig] = useState<GameConfig>(view.match.config);
  const [rings, setRings] = useState(view.match.config.ringPercents.join(', '));
  const locked = view.match.status !== 'lobby';
  const set = (patch: Partial<GameConfig>) => setConfig({ ...config, ...patch });
  const preset = (next: GameConfig) => {
    setConfig(next);
    setRings(next.ringPercents.join(', '));
  };
  const save = () => command({ type: 'config', config: { ...config, ringPercents: rings.split(',').map((r) => r.trim()).filter(Boolean).map(Number) } });
  return (
    <form className="stack loose rules" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <header className="row wrap apart"><h1>Rules</h1><div className="row wrap"><Button disabled={locked} onClick={() => preset(defaultConfig())}>Full match defaults</Button><Button disabled={locked} onClick={() => preset(practiceConfig())}>Practice defaults</Button><Button type="submit" kind="main" disabled={locked}>Save rules</Button></div></header>
      {locked && <p className="warn">Rules are locked while a match is running or finished. Open a new match to change them.</p>}
      <fieldset disabled={locked}><legend>Match</legend>
        <label className="check"><input type="checkbox" checked={config.practice} onChange={(e) => set({ practice: e.target.checked, ...(e.target.checked ? {} : { allowIncompleteSquads: false, durationMin: [60, 75, 90].includes(config.durationMin) ? config.durationMin : 75, deploymentSec: Math.max(300, config.deploymentSec) }) })} />Practice match: short times and incomplete squads allowed</label>
        <div className="rule-grid">
          <div className="field"><label htmlFor="duration">Minutes of play</label>
            {config.practice ? <input id="duration" type="number" min="3" max="90" value={config.durationMin} onChange={(e) => set({ durationMin: Number(e.target.value) })} />
              : <select id="duration" value={config.durationMin} onChange={(e) => set({ durationMin: Number(e.target.value) })}>{[60, 75, 90].map((n) => <option key={n} value={n}>{n}</option>)}</select>}</div>
          <div className="field"><label htmlFor="deploy">Deployment seconds</label><input id="deploy" type="number" min={config.practice ? 5 : 300} max="420" value={config.deploymentSec} onChange={(e) => set({ deploymentSec: Number(e.target.value) })} /></div>
          <div className="field"><label htmlFor="rings">Zone closures, % of play</label><input id="rings" value={rings} onChange={(e) => setRings(e.target.value)} placeholder="40, 60" /></div>
          {config.shooter && <div className="field"><label htmlFor="badge">Target badges</label><select id="badge" value={config.badgeMode} onChange={(e) => set({ badgeMode: e.target.value as GameConfig['badgeMode'] })}><option value="both">Printed or on the phone</option><option value="printed">Printed only</option><option value="live">On the phone only</option></select></div>}
        </div>
        {config.practice && <label className="check"><input type="checkbox" checked={config.allowIncompleteSquads} onChange={(e) => set({ allowIncompleteSquads: e.target.checked })} />Allow squads with fewer than four people</label>}
        <label className="check"><input type="checkbox" checked={config.lateJoin} onChange={(e) => set({ lateJoin: e.target.checked })} />Late players can fill empty seats until the finale</label>
      </fieldset>
      <fieldset disabled={locked}><legend>How it plays</legend>
        <label className="check"><input type="checkbox" checked={config.hunt} onChange={(e) => set({ hunt: e.target.checked })} />Live location game: everyone is on the map, QR codes are hidden, and the final needs a pass</label>
        {config.hunt && <label className="check"><input type="checkbox" checked={config.locationRequired} onChange={(e) => set({ locationRequired: e.target.checked })} />Players must share their location. You can excuse a player under Squads</label>}
        <label className="check"><input type="checkbox" checked={config.shooter} onChange={(e) => set({ shooter: e.target.checked })} />Camera shooter: The Boss can shoot target badges. Off, health is lost only outside the zone and in failed challenges</label>
        {!config.hunt && <p className="small soft">Classic rules: stations are on the map, rivals are not, and every squad plays the final.</p>}
      </fieldset>
      {GROUPS.filter((g) => (config.hunt || g.title !== 'Live location game') && (config.shooter || g.title !== 'Camera shooter')).map((g) => (
        <fieldset key={g.title} disabled={locked}><legend>{g.title}</legend><div className="rule-grid">
          {g.fields.map(([key, name]) => <div key={key} className="field"><label htmlFor={key}>{name}</label><input id={key} type="number" min="0" value={config[key]} onChange={(e) => set({ [key]: Number(e.target.value) })} /></div>)}
        </div></fieldset>
      ))}
      <fieldset disabled={locked}><legend>LinkedIn post</legend>
        <div className="field"><label htmlFor="post-tags">Names, pages and hashtags to add at the end</label><textarea id="post-tags" value={config.postTags} onChange={(e) => set({ postTags: e.target.value })} maxLength={400} placeholder="@Company Page #Teamwork" /><span className="small soft">After a match, each player gets a ready-made post to share. They can edit it first.</span></div>
      </fieldset>
      <fieldset disabled={locked}><legend>Points</legend><div className="rule-grid">
        {POINTS.filter(([key]) => config.shooter || key !== 'knockout').map(([key, name]) => <div key={key} className="field"><label htmlFor={key}>{name}</label><input id={key} type="number" min="0" value={config.points[key]} onChange={(e) => set({ points: { ...config.points, [key]: Number(e.target.value) } })} /></div>)}
      </div></fieldset>
    </form>
  );
}
