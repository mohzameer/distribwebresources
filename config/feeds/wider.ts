import type { FeedInput } from './types';

/**
 * Everything that is not engineering: essays, science, and progress / big-picture writing.
 *
 * These lanes match almost none of the keywords in scoring.ts, so nearly every item sits at
 * the baseline score and would never win a slot against a Raft post. They are not meant to:
 * the recommended page gives each flavour its own seats (see `mixes` in recommend.ts), so
 * an essay only ever competes with other essays.
 */
export const widerFeeds: FeedInput[] = [
  // --- essays and ideas ---
  { id: 'aeon', name: 'Aeon', topic: 'ideas', url: 'https://aeon.co/essays/feed.rss', homepage: 'https://aeon.co/essays', expectCadenceDays: 3, notes: 'Essays only: /feed.rss also carries videos.' },
  { id: 'psyche', name: 'Psyche', topic: 'ideas', url: 'https://psyche.co/feed.rss', homepage: 'https://psyche.co/', expectCadenceDays: 3 },
  { id: 'noema', name: 'Noema', topic: 'ideas', url: 'https://www.noemamag.com/feed', homepage: 'https://www.noemamag.com/', expectCadenceDays: 5 },
  { id: 'marginalian', name: 'The Marginalian', topic: 'ideas', url: 'https://www.themarginalian.org/feed/', homepage: 'https://www.themarginalian.org/', expectCadenceDays: 5 },
  { id: 'publicdomainreview', name: 'The Public Domain Review', topic: 'ideas', url: 'https://publicdomainreview.org/rss.xml', homepage: 'https://publicdomainreview.org/', expectCadenceDays: 10 },

  // --- science and tech ---
  { id: 'quanta', name: 'Quanta Magazine', topic: 'science', url: 'https://www.quantamagazine.org/feed/', homepage: 'https://www.quantamagazine.org/', expectCadenceDays: 5 },
  { id: 'knowable', name: 'Knowable Magazine', topic: 'science', url: 'https://knowablemagazine.org/rss', homepage: 'https://knowablemagazine.org/', expectCadenceDays: 7 },
  { id: 'undark', name: 'Undark', topic: 'science', url: 'https://undark.org/feed/', homepage: 'https://undark.org/', expectCadenceDays: 14 },
  { id: 'technium', name: 'The Technium (Kevin Kelly)', topic: 'science', url: 'https://feedpress.me/TheTechnium', homepage: 'https://kk.org/thetechnium/', expectCadenceDays: 10 },

  // --- progress and big-picture thinking ---
  { id: 'worksinprogress', name: 'Works in Progress', topic: 'progress', url: 'https://www.worksinprogress.news/feed', homepage: 'https://worksinprogress.co/', expectCadenceDays: 7, notes: 'worksinprogress.co itself publishes no feed (checked Dec 2026); this is the same team\'s newsletter, which announces each article.' },
  { id: 'asterisk', name: 'Asterisk', topic: 'progress', url: 'https://asteriskmag.com/feed', homepage: 'https://asteriskmag.com/', expectCadenceDays: 60, slow: true, notes: 'Publishes by issue, so it is quiet for weeks and then busy.' },
];
