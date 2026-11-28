import { Timeline, groupByDay } from '../../components/variants/Timeline';
import { getWindow, type Item } from '../../src/lanes';
import { awsFeeds } from '../../config/feeds/aws';
import { RETENTION } from '../../config/retention';

/** Cached like the home page: the data only changes when ingest runs. */
export const revalidate = 300;

/**
 * Every AWS item in the window, newest first, grouped by day.
 *
 * Unlike the AWS lane on the front page and /t/aws, no per-source caps apply: this is the
 * "show me everything AWS shipped" view, so What's New is not trimmed to five items.
 */
export default async function AwsNewsPage() {
  let items: Item[];
  try {
    items = (await getWindow()).filter((i) => i.topic === 'aws');
  } catch (err) {
    return (
      <main>
        <header className="masthead"><h1>AWS News</h1></header>
        <div className="banner">
          Could not reach the database. {err instanceof Error ? err.message : ''}
        </div>
      </main>
    );
  }

  const now = Date.now();
  items.sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());

  const counts = new Map<string, number>();
  for (const i of items) counts.set(i.sourceId, (counts.get(i.sourceId) ?? 0) + 1);
  const sources = awsFeeds
    .map((f) => ({ id: f.id, name: f.name, count: counts.get(f.id) ?? 0 }))
    .filter((s) => s.count > 0);
  const unread = items.filter((i) => !i.readAt).length;

  return (
    <main>
      <div className="ears">
        <span>AWS News</span>
        <nav>
          <a href="/">recommended</a>
          <a href="/front">front page</a>
          <a href="/sources">sources</a>
          <a href="/saved">saved</a>
        </nav>
      </div>

      <header className="masthead">
        <h1>AWS News</h1>
      </header>

      <div className="dateline">
        <span>Every AWS update, newest first</span>
        <span>
          {items.length} articles &middot; {unread} unread &middot; {RETENTION.itemTtlDays}-day window
        </span>
        <span>
          <a className="more" href="https://aws.amazon.com/new/" target="_blank" rel="noopener noreferrer">
            aws.amazon.com/new &rarr;
          </a>
        </span>
      </div>

      {sources.length > 0 ? (
        <p className="note">
          {sources.map((s, n) => (
            <span key={s.id}>
              {n > 0 ? ' · ' : ''}
              <a href={`/s/${s.id}`}>{s.name}</a> {s.count}
            </span>
          ))}
        </p>
      ) : null}

      <Timeline days={groupByDay(items, now)} />
    </main>
  );
}
