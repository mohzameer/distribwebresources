'use client';

import { useState } from 'react';
import { ItemActions, OpenLink } from './ItemActions';
import { SourceLink } from './SourceLink';
import { TOPIC_LABELS, isWider, type Topic } from '../config/scoring';
import { RECOMMEND } from '../config/recommend';
import type { RecView, SeatView } from './variants/ForYou';

type Marks = { read?: boolean; saved?: boolean };

/**
 * The spare to swap in for a row: the same flavour if there is one, otherwise the same
 * side of the engineering / everything-else divide, so rotating does not unmix the page.
 */
function spareFor(outgoing: SeatView, queue: SeatView[]): SeatView | undefined {
  const wider = isWider(outgoing.item.topic);
  return (
    queue.find((spare) => spare.flavour === outgoing.flavour) ??
    queue.find((spare) => isWider(spare.item.topic) === wider) ??
    queue[0]
  );
}

/**
 * The lead story and the ranked column: a refresh button that deals a whole new mix, and a
 * rotate button on every row that swaps just that one.
 *
 * Both are entirely client-side. Every mix and every spare was chosen during the same
 * render and shipped with the page -- so a swap is instant and costs no query. That matters
 * more here than it looks: this page is served from the ISR cache precisely so a view
 * touches Postgres zero times, and Neon's free compute auto-suspends when idle. A server
 * action per click would wake the database every time and throw that away.
 *
 * Nothing is lost by either button. Refreshing steps round a loop, each mix keeps the rows
 * rotated into it, and a rotated-out row goes to the back of the queue of spares.
 *
 * The ranking breaks over two blocks. The first `columnPicks` sit in the narrow column
 * beside the lead, which is all the room the lead's height gives; the rest continue
 * below in two columns. It is one list and one set of ranks either way -- the split is
 * purely where the page runs out of column.
 */
export function RotatingRecs({
  mixes: initialMixes,
  bench,
}: {
  mixes: SeatView[][];
  bench: SeatView[];
}) {
  const [mixes, setMixes] = useState(initialMixes);
  const [current, setCurrent] = useState(0);
  const [queue, setQueue] = useState(bench);
  /** Articles swapped in by hand, so only those animate -- not the whole page on load. */
  const [spun, setSpun] = useState<string[]>([]);
  /** After a refresh every row is new, so every row animates. */
  const [refreshed, setRefreshed] = useState(false);
  /**
   * Reads and saves made since the page loaded. The mixes live in state, so without this a
   * row would forget them as soon as a refresh unmounted it.
   */
  const [marks, setMarks] = useState<Record<string, Marks>>({});
  const exhausted = queue.length === 0;

  const mark = (id: string, change: Marks) =>
    setMarks((prev) => ({ ...prev, [id]: { ...prev[id], ...change } }));

  const refresh = () => {
    setCurrent((current + 1) % mixes.length);
    setRefreshed(true);
  };

  const rotate = (row: number) => {
    const outgoing = mixes[current]?.[row];
    const next = outgoing && spareFor(outgoing, queue);
    if (!next) return;
    setMixes(
      mixes.map((mix, m) => (m === current ? mix.map((rec, i) => (i === row ? next : rec)) : mix)),
    );
    setQueue([...queue.filter((spare) => spare !== next), outgoing]);
    setSpun([...spun, next.item.id]);
  };

  const rows = (mixes[current] ?? []).map((rec) => ({
    ...rec,
    item: { ...rec.item, ...marks[rec.item.id] },
  }));
  const [lead, ...picks] = rows;
  const swapped = (id: string) => refreshed || spun.includes(id);

  if (!lead) {
    return (
      <p className="empty">
        Nothing to recommend: every article in the window has been read or saved.
      </p>
    );
  }

  const kicker = TOPIC_LABELS[lead.item.topic as Topic] ?? lead.item.topic;
  const column = picks.slice(0, RECOMMEND.columnPicks);
  const overflow = picks.slice(RECOMMEND.columnPicks);

  return (
    <>
      {mixes.length > 1 ? (
        <div className="mix-bar">
          <span className="mix-count" aria-live="polite">
            Mix {current + 1} of {mixes.length}
          </span>
          <button type="button" className="mix-refresh" onClick={refresh}>
            <span aria-hidden="true">{'↻'}</span> Refresh the mix
          </button>
        </div>
      ) : null}

      <div className="recs">
        <article
          /* Keyed on the article so a swap remounts the node and the animation runs. */
          key={lead.item.id}
          className={`lead${lead.item.read ? ' read' : ''}${swapped(lead.item.id) ? ' swapped' : ''}`}
        >
          <div className="rec-kickers">
            <span className="kicker">{kicker}</span>
            {/* The fallback reason is the lane's name, which the kicker already says. */}
            {lead.why === kicker ? null : <Why rec={lead} />}
            <RotateButton onClick={() => rotate(0)} exhausted={exhausted} />
          </div>
          <h2>
            <OpenLink
              id={lead.item.id}
              url={lead.item.url}
              read={lead.item.read}
              onRead={() => mark(lead.item.id, { read: true })}
            >
              {lead.item.title}
            </OpenLink>
          </h2>
          <Byline item={lead.item} />
          {lead.item.imageUrl ? (
            <figure>
              <img src={lead.item.imageUrl} alt="" />
            </figure>
          ) : null}
          {lead.item.summary ? <p className="standfirst">{lead.item.summary}</p> : null}
          <ItemActions
            id={lead.item.id}
            read={lead.item.read}
            saved={lead.item.saved}
            compact
            onChange={(change) => mark(lead.item.id, change)}
          />
        </article>

        <ol className="picks">
          {column.map((rec, index) => (
            <PickRow
              key={rec.item.id}
              rec={rec}
              index={index}
              spun={swapped(rec.item.id)}
              exhausted={exhausted}
              onRotate={rotate}
              onMark={mark}
            />
          ))}
        </ol>
      </div>

      {overflow.length > 0 ? (
        <section className="band more-recs">
          <div className="band-head">
            <h2>More for you</h2>
            <span className="count">The same mix, continued</span>
          </div>
          <ol className="picks picks-grid" start={RECOMMEND.columnPicks + 2}>
            {overflow.map((rec, offset) => {
              const index = offset + RECOMMEND.columnPicks;
              return (
                <PickRow
                  key={rec.item.id}
                  rec={rec}
                  index={index}
                  spun={swapped(rec.item.id)}
                  exhausted={exhausted}
                  onRotate={rotate}
                  onMark={mark}
                />
              );
            })}
          </ol>
        </section>
      ) : null}
    </>
  );
}

/** One row of the ranking. Identical in both blocks, ranks included. */
function PickRow({
  rec,
  index,
  spun,
  exhausted,
  onRotate,
  onMark,
}: {
  rec: RecView;
  index: number;
  spun: boolean;
  exhausted: boolean;
  /** Takes the row's place in the mix, where the lead is 0. */
  onRotate: (row: number) => void;
  onMark: (id: string, change: Marks) => void;
}) {
  return (
    <li
      className={[rec.item.read ? 'read' : '', spun ? 'swapped' : '']
        .filter(Boolean)
        .join(' ') || undefined}
    >
      <span className="rank">{index + 2}</span>
      <div className="pick-body">
        <h3>
          <OpenLink
            id={rec.item.id}
            url={rec.item.url}
            read={rec.item.read}
            onRead={() => onMark(rec.item.id, { read: true })}
          >
            {rec.item.title}
          </OpenLink>
        </h3>
        <p className="pick-sub">
          <SourceLink item={rec.item} className="src" />
          <span className="dot">&middot;</span>
          <span>{rec.item.ageLabel}</span>
          <Why rec={rec} />
        </p>
      </div>
      <div className="pick-actions">
        <RotateButton onClick={() => onRotate(index + 1)} exhausted={exhausted} />
        <ItemActions
          id={rec.item.id}
          read={rec.item.read}
          saved={rec.item.saved}
          onChange={(change) => onMark(rec.item.id, change)}
        />
      </div>
    </li>
  );
}

function RotateButton({ onClick, exhausted }: { onClick: () => void; exhausted: boolean }) {
  return (
    <button
      type="button"
      className="rotate"
      onClick={onClick}
      disabled={exhausted}
      aria-label={exhausted ? 'No more spare picks' : 'Swap this for a different article'}
      title={
        exhausted
          ? 'No spare picks left — reload for a fresh set'
          : 'Swap this for a different article'
      }
    >
      {'↻'}
    </button>
  );
}

function Why({ rec }: { rec: RecView }) {
  return <span className={`why why-${rec.whyKind}`}>{rec.why}</span>;
}

function Byline({ item }: { item: RecView['item'] }) {
  return (
    <p className="byline">
      By <SourceLink item={item} className="src" />{' '}
      <span className="when">&middot; {item.ageLabel}</span>
      {item.hnUrl ? (
        <>
          {' '}
          <a className="hn" href={item.hnUrl} target="_blank" rel="noopener noreferrer">
            HN{item.hnPoints ? ` ${item.hnPoints}` : ''}
          </a>
        </>
      ) : null}
    </p>
  );
}
