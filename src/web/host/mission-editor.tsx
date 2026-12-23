import { useState } from 'react';
import { LEVELS, MISSION_INFO, MISSION_TYPES } from '../../shared/constants.ts';
import type { MissionType } from '../../shared/constants.ts';
import type { Campus, MissionDef } from '../../shared/campus.ts';
import { Button } from '../ui/common.tsx';
import { makeId, useCampus } from './campus-store.ts';
import { ConfirmButton } from './confirm.tsx';

/** These two are written by the Game Master, so there is nothing for the game to make harder. */
const WRITTEN = new Set<MissionType>(['relay', 'question']);

export function MissionEditor() {
  const { campus, dirty, edit, save, load } = useCampus();
  const [chosen, setChosen] = useState<string | null>(null);
  if (!campus) return <p>Loading missions…</p>;
  if (campus.checkpoints.length === 0) return <div className="stack"><h1>Missions</h1><p>Missions belong to stations. Add stations under Campus first.</p></div>;
  const mission = campus.missions.find((m) => m.id === chosen);
  const add = (checkpointId: string) => {
    const id = makeId('m');
    edit((d) => { d.missions.push({ id, checkpointId, type: 'breaker', title: 'New challenge', brief: '', points: 100, minPresent: 2, timeLimitSec: 0, difficulty: 1, enabled: true, question: '', answers: [], route: [] }); });
    setChosen(id);
  };
  return (
    <div className="editor">
      <header className="row wrap apart"><h1>Missions</h1>
        <div className="row wrap">{dirty && <><span className="warn">Unsaved changes</span><Button kind="quiet" onClick={load}>Discard</Button></>}<Button kind="main" disabled={!dirty} onClick={save}>Save missions</Button></div>
      </header>
      <div className="mission-grid">
        <div className="stack loose">
          {campus.checkpoints.map((c) => (
            <section key={c.id} className="stack tight">
              <h3>{c.label}</h3>
              <ul className="mission-list">
                {campus.missions.filter((m) => m.checkpointId === c.id).map((m) => (
                  <li key={m.id}><button type="button" aria-pressed={m.id === chosen} onClick={() => setChosen(m.id)}><span className="grow">{m.title}<span className="small soft">{MISSION_INFO[m.type].name}{!m.enabled && ', off'}</span></span><strong>+{m.points}</strong></button></li>
                ))}
              </ul>
              <button type="button" className="link" onClick={() => add(c.id)}>+ Mission at {c.label}</button>
            </section>
          ))}
        </div>
        <aside className="inspector">{mission ? <MissionPanel key={mission.id} m={mission} campus={campus} onGone={() => setChosen(null)} /> : <p className="soft">Choose a mission to edit it. The game makes the puzzles itself, a different one for every squad. Only “Local knowledge” questions need your own words.</p>}</aside>
      </div>
    </div>
  );
}

function MissionPanel({ m, campus, onGone }: { m: MissionDef; campus: Campus; onGone: () => void }) {
  const { edit } = useCampus();
  const [answers, setAnswers] = useState(m.answers.join('\n'));
  const change = (apply: (x: MissionDef) => void) => edit((d) => apply(d.missions.find((x) => x.id === m.id)!));
  const label = (id: string) => campus.checkpoints.find((c) => c.id === id)?.label ?? '?';
  return (
    <div className="stack">
      <div className="field"><label htmlFor="m-title">Title</label><input id="m-title" value={m.title} maxLength={60} onChange={(e) => { const v = e.target.value; change((x) => { x.title = v; }); }} /></div>
      <div className="field"><label htmlFor="m-type">Type</label><select id="m-type" value={m.type} onChange={(e) => { const v = e.target.value as MissionType; change((x) => { x.type = v; }); }}>{MISSION_TYPES.map((t) => <option key={t} value={t}>{MISSION_INFO[t].name}</option>)}</select><p className="small soft">{MISSION_INFO[m.type].blurb}</p></div>
      <div className="field"><label htmlFor="m-brief">Story line (optional)</label><textarea id="m-brief" value={m.brief} maxLength={300} onChange={(e) => { const v = e.target.value; change((x) => { x.brief = v; }); }} /></div>
      {m.type === 'question' && (
        <>
          <div className="field"><label htmlFor="m-q">Question</label><textarea id="m-q" value={m.question} maxLength={400} onChange={(e) => { const v = e.target.value; change((x) => { x.question = v; }); }} /></div>
          <div className="field"><label htmlFor="m-a">Accepted answers, one per line</label><textarea id="m-a" value={answers} onChange={(e) => { const v = e.target.value; setAnswers(v); change((x) => { x.answers = v.split('\n').map((a) => a.trim()).filter(Boolean).slice(0, 10); }); }} /></div>
        </>
      )}
      {m.type === 'relay' && (
        <div className="stack tight"><strong>Route</strong>
          <ol className="route-edit">{m.route.map((r, i) => <li key={`${r}-${String(i)}`}><span className="grow">{i + 1}. {label(r)}</span><button type="button" className="link" onClick={() => change((x) => { x.route.splice(i, 1); })}>Remove</button></li>)}</ol>
          {m.route.length < 6 && <select value="" aria-label="Add a stop" onChange={(e) => { const v = e.target.value; if (v) change((x) => { x.route.push(v); }); }}><option value="">Add a stop…</option>{campus.checkpoints.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>}
          <p className="small soft">At least two stops. A stop in a zone that closes early can leave a squad stranded.</p>
        </div>
      )}
      {!WRITTEN.has(m.type) && <div className="field"><label htmlFor="m-level">Difficulty</label><select id="m-level" value={m.difficulty} onChange={(e) => { const v = Number(e.target.value); change((x) => { x.difficulty = v; }); }}>{LEVELS.map((l, i) => <option key={l} value={i + 1}>{l}</option>)}</select></div>}
      <div className="row">
        <div className="field grow"><label htmlFor="m-points">Points</label><input id="m-points" type="number" min="0" max="1000" step="10" value={m.points} onChange={(e) => { const v = Number(e.target.value); change((x) => { x.points = v; }); }} /></div>
        <div className="field grow"><label htmlFor="m-present">People needed</label><select id="m-present" value={m.minPresent} onChange={(e) => { const v = Number(e.target.value); change((x) => { x.minPresent = v; }); }}>{[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}</option>)}</select></div>
      </div>
      <div className="field"><label htmlFor="m-time">Time limit in seconds (0 for the usual, {MISSION_INFO[m.type].limitSec || 'none'})</label><input id="m-time" type="number" min="0" max="1800" step="10" value={m.timeLimitSec} onChange={(e) => { const v = Number(e.target.value); change((x) => { x.timeLimitSec = v; }); }} /></div>
      <label className="check"><input type="checkbox" checked={m.enabled} onChange={(e) => { const v = e.target.checked; change((x) => { x.enabled = v; }); }} />In use</label>
      <ConfirmButton kind="danger" label="Delete mission" title={`Delete “${m.title}”?`} confirm="Delete" onConfirm={async () => { edit((d) => { d.missions = d.missions.filter((x) => x.id !== m.id); }); onGone(); }}><p>It disappears once you save.</p></ConfirmButton>
    </div>
  );
}
