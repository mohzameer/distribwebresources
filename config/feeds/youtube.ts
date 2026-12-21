import { youtube, type FeedInput } from './types';

/**
 * Science and history on YouTube, long-form videos only (see `youtube()` in types.ts).
 *
 * Added for new videos as they come, not the back catalogue: `since` is when they were
 * added, so a channel starts empty and fills one upload at a time. Science channels share
 * the science lane with the magazines; history goes in with the essays, which already
 * carries The Public Domain Review.
 *
 * Invicta was considered and left out: by December 2026 it was mostly Warhammer and Total War
 * game videos.
 *
 * Channel ids were read from each channel's own page (its canonical /channel/ link), not
 * typed from memory.
 */
const since = '2026-12-21T16:00:00Z';

const science: FeedInput[] = [
  youtube('UCHnyfMqiRRG1u-2MsSQLbXA', 'veritasium', 'Veritasium', 'science'),
  youtube('UCsXVk37bltHxD1rDPwtNM8Q', 'kurzgesagt', 'Kurzgesagt', 'science'),
  youtube('UC6107grRI4m0o2-emgoDnAA', 'smartereveryday', 'SmarterEveryDay', 'science'),
  youtube('UCEIwxahdLz7bap-VDs9h35A', 'stevemould', 'Steve Mould', 'science'),
  youtube('UCYO_jab_esuFRV4b17AJtAw', '3blue1brown', '3Blue1Brown', 'science'),
  youtube('UC7_gcs09iThXybpVgjHZ_7g', 'pbsspacetime', 'PBS Space Time', 'science'),
  youtube('UCoxcjq-8xIDTYp3uz647V5A', 'numberphile', 'Numberphile', 'science'),
  youtube('UCFhXFikryT4aFcLkLw2LBLA', 'nilered', 'NileRed', 'science', { slow: true, notes: 'Months between videos.' }),
];

const history: FeedInput[] = [
  youtube('UCMmaBzfCCwZ2KqaBJjkj0fw', 'kingsandgenerals', 'Kings and Generals', 'ideas', { notes: 'The busiest here: a dozen long videos a month.' }),
  youtube('UCvPXiKxH-eH9xq-80vpgmKQ', 'epichistory', 'Epic History', 'ideas'),
  youtube('UCsaGKqPZnGp_7N80hcHySGQ', 'tastinghistory', 'Tasting History with Max Miller', 'ideas', { notes: 'Its descriptions are all links, so videos arrive without a summary.' }),
  youtube('UCqBiWcuTF8IaLH7wBqnihsQ', 'toldinstone', 'toldinstone', 'ideas'),
  youtube('UCT6Y5JJPKe_JDMivpKgVXew', 'fallofcivilizations', 'Fall of Civilizations', 'ideas', { slow: true, notes: 'Hours-long episodes, months apart.' }),
  youtube('UCv_vLHiWVBh_FR9vbeuiY-A', 'historiacivilis', 'Historia Civilis', 'ideas', { slow: true }),
  youtube('UCNIuvl7V8zACPpTmmNIqP2A', 'oversimplified', 'OverSimplified', 'ideas', { slow: true, notes: 'Last upload was two years ago; kept for when it returns.' }),
];

export const youtubeFeeds: FeedInput[] = [...science, ...history].map((feed) => ({ ...feed, since }));
