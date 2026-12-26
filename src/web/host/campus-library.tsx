import { useCallback, useEffect, useState } from 'react';
import { REVIEW_INFO, REVIEW_ITEMS } from '../../shared/campus.ts';
import type { Campus } from '../../shared/campus.ts';
import type { CampusReport } from '../../shared/protocol.ts';
import { api } from '../lib/api.ts';
import { Button, Sheet } from '../ui/common.tsx';
import { useCampus } from './campus-store.ts';
import type { DraftRow, Loaded } from './campus-store.ts';
import { ConfirmButton } from './confirm.tsx';
import { act, useHost } from './store.ts';

interface Version { id: number; name: string; reason: string; stations: number; at: string }

/** Drafts, earlier versions and files that came with the game. Nothing here changes what players get without a clear yes. */
export function CampusLibrary({ onClose }: { onClose: () => void }) {
  const { live, dirty, openDraft, load } = useCampus();
  const [drafts, setDrafts] = useState<DraftRow[]>([]);
  const [versions, setVersions] = useState<Version[]>([]);
  const [templates, setTemplates] = useState<{ file: string; name: string; stations: number }[]>([]);
  const [looking, setLooking] = useState<{ version: Version; report: CampusReport } | null>(null);
  const refresh = useCallback(() => act(async () => {
    const [d, v, t] = await Promise.all([api<DraftRow[]>('GET', '/api/host/drafts'), api<Version[]>('GET', '/api/host/campus/versions'), api<typeof templates>('GET', '/api/host/templates')]);
    setDrafts(d); setVersions(v); setTemplates(t);
  }), []);
  useEffect(() => { void refresh(); }, [refresh]);
  const open = async (id: string) => { if (await openDraft(id)) onClose(); };
  const start = (body: object) => act(async () => { const { id } = await api<{ id: string }>('POST', '/api/host/drafts', body); await open(id); });
  return (
    <Sheet wide title="Drafts and earlier versions" onClose={onClose}>
      {dirty && <p className="warn">You have unsaved changes on the drawing board. Save or discard them before you open something else.</p>}
      <section className="stack"><h3>Drafts</h3>
        <p className="small soft">Players never see a draft. Work on it for as long as you like, and make it the current campus when it is ready.</p>
        <ul className="library">{drafts.map((d) => (
          <li key={d.id}><span className="grow"><strong>{d.name}</strong><span className="small soft">{d.stations} stations, changed {new Date(d.at).toLocaleString()}</span></span>
            <Button className="small" disabled={dirty} onClick={() => open(d.id)}>Open</Button>
            <ConfirmButton kind="quiet" label="Delete" title={`Delete the draft “${d.name}”?`} confirm="Delete it" onConfirm={async () => { await act(() => api('DELETE', `/api/host/drafts/${d.id}`), 'Draft deleted'); await refresh(); }}><p>The current campus is not touched. Save the draft to a file first if you may need it again.</p></ConfirmButton></li>
        ))}</ul>
        <div className="row wrap"><Button disabled={dirty || !live} onClick={() => start({ campus: live!.campus })}>Copy the current campus into a draft</Button></div>
      </section>
      {templates.length > 0 && <section className="stack"><h3>Came with this copy of the game</h3>
        <ul className="library">{templates.map((t) => <li key={t.file}><span className="grow"><strong>{t.name}</strong><span className="small soft">{t.stations} stations</span></span><Button className="small" disabled={dirty} onClick={() => start({ template: t.file })}>Open as a draft</Button></li>)}</ul></section>}
      <section className="stack"><h3>Earlier versions</h3>
        {versions.length === 0 && <p className="small soft">Each time the current campus changes, the one before is kept here, with the codes on its posters.</p>}
        <ul className="library">{versions.map((v) => (
          <li key={v.id}><span className="grow"><strong>{v.name}</strong><span className="small soft">{v.stations} stations, until {new Date(v.at).toLocaleString()}. {v.reason}</span></span>
            <Button className="small" onClick={() => act(async () => { const { report } = await api<{ report: CampusReport }>('GET', `/api/host/campus/versions/${v.id}`); setLooking({ version: v, report }); })}>Compare and go back</Button></li>
        ))}</ul>
      </section>
      {looking && (
        <Sheet title={`Go back to “${looking.version.name}”?`} onClose={() => setLooking(null)}>
          <Report report={looking.report} />
          <p className="small">Posters printed for this version work again. The campus that is current now is kept as a version too.</p>
          <Button kind="main" onClick={async () => {
            const ok = await act(() => api<Loaded>('POST', `/api/host/campus/versions/${looking.version.id}/restore`, { revision: live?.revision ?? 0 }), 'The earlier campus is current again');
            if (ok) { setLooking(null); await load(); await refresh(); }
          }}>Go back to this version</Button>
        </Sheet>
      )}
    </Sheet>
  );
}

/** What would change, and what still stands in the way. */
export function Report({ report: r }: { report: CampusReport }) {
  const list = (items: string[]) => (items.length > 8 ? `${items.slice(0, 8).join(', ')} and ${items.length - 8} more` : items.join(', '));
  return (
    <div className="stack">
      <p>Stations: {r.stations}, with {r.open} open for play and {r.waiting} waiting for approval. Missions: {r.missions}. Restricted areas: {r.restricted}.</p>
      <ul className="changes">
        <li>{r.postersKept === 0 ? 'No printed poster stays valid.' : `Printed posters that stay valid: ${r.postersKept}.`}</li>
        {r.added.length > 0 && <li>New stations, which need posters: {list(r.added)}.</li>}
        {r.removed.length > 0 && <li>No longer there: {list(r.removed)}. Take their posters down.</li>}
        {r.renumbered.length > 0 && <li>Get another number, so their posters have to be printed again: {list(r.renumbered)}.</li>}
      </ul>
      {r.problems.length > 0 && <div><strong>No match can start until this is solved</strong><ul className="problems">{r.problems.map((p) => <li key={p}>{p}</li>)}</ul></div>}
      {r.review.length > 0 && <div><strong>Practice only, until this is confirmed</strong><ul className="problems">{r.review.map((p) => <li key={p}>{p}</li>)}</ul></div>}
      {r.warnings.length > 0 && <div><strong>Worth a look</strong><ul className="problems">{r.warnings.map((p) => <li key={p}>{p}</li>)}</ul></div>}
    </div>
  );
}

/** The bar over a draft: what it is, how far it is, and the step that puts it in front of players. */
export function DraftBar() {
  const { campus, live, report, dirty, activate, closeDraft } = useCampus();
  const status = useHost((s) => s.view?.match.status);
  const running = status !== 'lobby' && status !== 'ended';
  if (!campus || !report) return null;
  return (
    <section className="draft-bar">
      <div className="grow"><strong>Draft: {campus.name}</strong><p className="small">Players still get “{live?.campus.name}”. {report.open} of {report.stations} stations are open for play, {report.review.length + report.problems.length} {report.review.length + report.problems.length === 1 ? 'thing' : 'things'} to do.</p></div>
      <Button kind="quiet" disabled={dirty} onClick={closeDraft}>Back to the current campus</Button>
      <ConfirmButton label="Make this the current campus" title={`Make “${campus.name}” the current campus?`} confirm="Make it current" disabled={dirty || running} onConfirm={activate}>
        <Report report={report} />
        <p className="small">“{live?.campus.name}” is kept under earlier versions, with its poster codes, so you can go back.</p>
      </ConfirmButton>
    </section>
  );
}

/** What the organiser confirms on site. The game cannot know any of it, and takes nobody's word but theirs. */
export function Review({ campus, onChange }: { campus: Campus; onChange: (review: NonNullable<Campus['review']>) => void }) {
  const review = campus.review;
  if (!review) return null;
  return (
    <section className="stack panel"><h3>Checked on site</h3>
      <p className="small soft">Tick what you, or someone you trust, has really checked. A full match needs all of it. Practice matches do not.</p>
      {REVIEW_ITEMS.map((item) => <label key={item} className="check"><input type="checkbox" checked={review[item]} onChange={(e) => onChange({ ...review, [item]: e.target.checked })} />{REVIEW_INFO[item]}</label>)}
    </section>
  );
}
