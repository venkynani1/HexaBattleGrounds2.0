import { useEffect, useState } from 'react';
import { ROLE_INFO, ROLES, SHOOTER } from '../../shared/constants.ts';
import type { PlayerView } from '../../shared/protocol.ts';
import { photoImage } from '../lib/api.ts';
import { squadNumber } from '../lib/names.ts';
import { drawFramed, openImage, toBlob } from '../lib/photo.ts';
import { Button } from '../ui/common.tsx';
import { useStore } from './store.ts';

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A first draft in the player's own voice. They can change every word before they share it. */
export function draftPost({ squad, me, match }: PlayerView, rank: number | null): string {
  const mates = squad.members.filter((m) => m.id !== me.id).map((m) => m.name);
  const did = [
    ...(me.stats.missions ? [`solved ${count(me.stats.missions, 'mission')}`] : []),
    `scored ${count(squad.score, 'point')}`,
    ...(match.config.shooter && me.role === SHOOTER && me.stats.knockouts ? [`landed ${count(me.stats.knockouts, 'knockout')}`] : []),
    ...(me.role === 'medic' && me.stats.revives ? [`brought teammates back ${count(me.stats.revives, 'time')}`] : []),
  ];
  const list = did.length > 1 ? `${did.slice(0, -1).join(', ')} and ${did.at(-1)}` : did[0];
  return [
    rank === 1 ? 'We won Office Shadows!' : 'We just played Office Shadows, a real-world squad game across our campus.',
    `I played as ${ROLE_INFO[me.role].name} for ${squad.name}${mates.length ? `, with ${mates.join(', ')}` : ''}. Together we ${list}.`,
    'Four roles, one squad, and nobody gets through it alone. Thank you to everyone who made it happen.',
    match.config.postTags,
  ].filter(Boolean).join('\n\n');
}

const W = 1080;
const H = 1350;
const COLOURS = { gunner: '#ffb52e', scout: '#35d8ff', decoder: '#c79bff', medic: '#46e68f' };

async function drawCard({ squad, me, match }: PlayerView, rank: number | null, photo: Blob | null): Promise<Blob> {
  await Promise.all(['italic 800 80px "Barlow Condensed"', '600 30px "Barlow"'].map((f) => document.fonts.load(f)));
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d')!;
  const text = (t: string, x: number, y: number, font: string, colour: string, max = W - x - 60) => { g.font = font; g.fillStyle = colour; g.fillText(t, x, y, max); };
  const big = (px: number) => `italic 800 ${px}px "Barlow Condensed", sans-serif`;
  const plain = (px: number) => `600 ${px}px Barlow, sans-serif`;
  g.fillStyle = '#1b0f45';
  g.fillRect(0, 0, W, H);
  if (photo) drawFramed(g, await openImage(photo), { zoom: 1, x: 0, y: 0 }, { x: 0, y: 0, w: W, h: 760 });
  else {
    // Without a photo, the four role colours stand in for the four people.
    ROLES.forEach((r, i) => { g.fillStyle = COLOURS[r]; g.fillRect(i * (W / 4), 0, W / 4, 760); });
    g.textAlign = 'center';
    text(String(squad.number).padStart(2, '0'), W / 2, 580, big(620), '#1b0f45', W - 120);
    g.textAlign = 'left';
  }
  g.fillStyle = '#ffd91a';
  g.fillRect(0, 760, W, 104);
  text(`${squadNumber(squad.number).toUpperCase()}: ${squad.name}`, 60, 836, big(68), '#1b0f45');
  squad.members.forEach((m, i) => {
    const x = 60 + (i % 2) * 490;
    const y = 930 + Math.floor(i / 2) * 104;
    g.fillStyle = COLOURS[m.role];
    g.fillRect(x, y - 30, 8, 78);
    text(ROLE_INFO[m.role].name.toUpperCase(), x + 26, y, big(38), COLOURS[m.role], 430);
    text(m.name, x + 26, y + 42, plain(32), '#ffffff', 430);
  });
  const facts: [string, string][] = [
    [rank === null ? '-' : String(rank), 'place'], [String(squad.score), 'points'], [String(me.stats.missions), 'missions'], [String(me.stats.stations), 'stations'],
  ];
  facts.forEach(([value, label], i) => {
    text(value, 60 + i * 245, 1215, big(92), '#ffffff', 225);
    text(label, 60 + i * 245, 1255, plain(28), '#c3bdf0', 225);
  });
  text(`Office Shadows. ${match.campusName}, ${new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}`, 60, 1312, plain(26), '#c3bdf0');
  return toBlob(canvas, 'image/jpeg', 0.92);
}

function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function Memories({ view, rank }: { view: PlayerView; rank: number | null }) {
  const token = useStore((s) => s.token) ?? undefined;
  const toast = useStore((s) => s.toast);
  const [post, setPost] = useState(() => draftPost(view, rank));
  const [card, setCard] = useState<{ blob: Blob; url: string } | null>(null);
  const [photo, setPhoto] = useState<Blob | null>(null);
  const photoId = view.squad.photo?.id;

  useEffect(() => {
    let current = true;
    let url = '';
    void (async () => {
      const picture = photoId ? await photoImage(photoId, token).catch(() => null) : null;
      const blob = await drawCard(view, rank, picture);
      if (!current) return;
      url = URL.createObjectURL(blob);
      setPhoto(picture);
      setCard({ blob, url });
    })().catch(() => undefined);
    return () => { current = false; if (url) URL.revokeObjectURL(url); };
    // The match is over, so only the photo can still change.
    // oxlint-disable-next-line react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies
  }, [photoId, token]);

  const files = card ? [new File([card.blob], 'office-shadows-memory-card.jpg', { type: 'image/jpeg' }), ...(photo ? [new File([photo], 'office-shadows-squad.jpg', { type: 'image/jpeg' })] : [])] : [];
  const canShare = files.length > 0 && Boolean(navigator.canShare?.({ files }));
  const copy = async () => {
    try { await navigator.clipboard.writeText(post); return true; } catch { return false; }
  };
  const share = async () => {
    // Some apps, LinkedIn among them, drop the words when they receive pictures. A copy is ready to paste.
    const copied = await copy();
    try {
      await navigator.share({ files, text: post });
      if (copied) toast('If the words are missing, paste them. They are copied', 'info');
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast('Sharing did not work. Save the card and post it yourself', 'warn');
    }
  };
  const linkedIn = async () => {
    const page = window.open(`https://www.linkedin.com/feed/?shareActive=true&text=${encodeURIComponent(post)}`, '_blank', 'noopener');
    toast((await copy()) ? 'The post is copied too, in case LinkedIn opens empty' : page ? 'LinkedIn is opening' : 'Copy the text into LinkedIn', 'info');
  };

  return (
    <section className="stack memories">
      <h2>Your memories</h2>
      {card ? <img className="memory-card" src={card.url} alt={`Memory card for ${view.squad.name}`} /> : <p className="soft">Making your memory card</p>}
      <div className="row wrap">
        <Button className="grow" disabled={!card} onClick={() => download(card!.blob, 'office-shadows-memory-card.jpg')}>Save memory card</Button>
        {photo && <Button className="grow" onClick={() => download(photo, 'office-shadows-squad.jpg')}>Save squad photo</Button>}
      </div>
      <div className="field">
        <label htmlFor="post">Your LinkedIn post</label>
        <textarea id="post" value={post} onChange={(e) => setPost(e.target.value)} maxLength={3000} />
        <span className="small soft">Change anything you like. LinkedIn only tags people when you type @ and pick their name there. Ask your teammates before you post their picture.</span>
      </div>
      {canShare && <Button kind="main" onClick={share}>Share with pictures</Button>}
      <Button kind={canShare ? 'plain' : 'main'} onClick={linkedIn}>Open LinkedIn</Button>
      <Button kind="quiet" onClick={async () => { toast((await copy()) ? 'Post copied' : 'Select the text and copy it', 'good'); }}>Copy the post</Button>
    </section>
  );
}
