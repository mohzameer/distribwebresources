import type { Topic } from './scoring';

/**
 * What a seat on the recommended page can hold. `explore` is not a subject: it draws from
 * the engineering lanes, gated on how unfamiliar the article is.
 */
export type Flavour = 'distsys' | 'engineering' | 'ideas' | 'science' | 'progress' | 'news' | 'explore';

/** Which lanes each flavour draws from. */
export const FLAVOUR_TOPICS: Record<Flavour, readonly Topic[]> = {
  distsys: ['distsys'],
  engineering: ['devops', 'aws', 'engblogs'],
  ideas: ['ideas'],
  science: ['science'],
  progress: ['progress'],
  /** Exactly the three aggregators: Hacker News, Lobsters, Slashdot. */
  news: ['community'],
  explore: ['devops', 'distsys', 'aws', 'engblogs'],
};

/**
 * Every knob of the recommender in one place, in the same spirit as `scoring.ts`.
 *
 * There is no model here and no API call. The whole thing is 1960s information
 * retrieval -- TF-IDF vectors, cosine similarity, a Rocchio centroid of what you kept,
 * and maximal marginal relevance for diversity -- run over the ~1000 rows that are
 * already in memory for the page render. That is a deliberate choice, not a compromise:
 *
 *   - Collaborative filtering ("readers like you also read") is meaningless on a
 *     single-user site. There is no "users like you".
 *   - A hosted recommendations API would mean paying for it, shipping the catalogue and
 *     a click stream to a third party, and getting back a score nobody can explain.
 *   - Every number below is explicable, so every row on the page can state WHY it is
 *     there. That is the feature, not a consolation prize.
 *
 * The one honest weakness is cold start, and it is handled by `confidenceSeeds` rather
 * than hidden: the personal signal is scaled by how much feedback actually exists, so a
 * profile built from three clicks tilts the page by a few percent instead of taking it
 * over. It strengthens on its own as you read.
 */
export const RECOMMEND = {
  /** A keyword in the title says more about an article than one in the summary. */
  titleWeight: 2,
  summaryWeight: 1,
  /** "s3", "k8s" and "go" matter; single characters never do. */
  minTokenLength: 2,

  /**
   * How the taste profile is built. Saving something is a much louder signal than
   * opening it, so it counts for three times as much.
   */
  savedSeedWeight: 3,
  readSeedWeight: 1,
  /** Only the most recent seeds, so a profile tracks what you read *now*. */
  maxProfileSeeds: 40,

  /**
   * Feedback needed before the personal signal is trusted at full strength. Below it the
   * tilt is scaled linearly, so the page degrades to plain editorial ranking when there
   * is nothing to learn from instead of amplifying three accidental clicks.
   */
  confidenceSeeds: 25,

  /**
   * Personal affinity MULTIPLIES the editorial score rather than replacing it:
   *
   *   score = renderScore * (1 + affinityBoost * cosine(profile, item) * confidence)
   *
   * So a perfect topical match on a fully-trained profile is worth 2.5x, and a mediocre
   * article about your favourite subject still cannot outrank a genuinely excellent one.
   */
  affinityBoost: 1.5,
  /** Below this cosine the match is noise and the row explains itself editorially. */
  minAffinity: 0.04,

  /**
   * Maximal marginal relevance. 1.0 ranks purely by score and will happily show you five
   * write-ups of the same outage; 0 ranks purely by novelty. 0.72 keeps the strongest
   * items while refusing near-duplicates.
   */
  lambda: 0.72,
  /** Candidates considered per flavour, strongest first. Keeps the page render cheap. */
  candidatePool: 150,

  /**
   * THE MIX. The page is a set of complete editions, each a lead plus nineteen rows, and
   * the refresh button steps through them. Every one is drawn in the same render and shipped
   * with the page, as is one more pattern's worth of spares for the per-row rotate button,
   * so neither button needs a round trip. The whole point of the ISR cache here is that a
   * page view touches Postgres zero times, and Neon's free compute auto-suspends when idle:
   * a server action per click would wake it every time and undo that.
   *
   * Seats belong to flavours and articles only compete within their own flavour. Ranking
   * everything together cannot produce a mixed page: the keyword rules were written for
   * engineering, so a Raft post scores 10 and the best essay of the month scores 3. The
   * aggregators had the same problem (see `news` below).
   */
  mixes: {
    /** No article appears in two mixes, so this is also how deep each flavour is mined. */
    count: 5,
    /**
     * One edition, in reading order. It alternates engineering with everything else, with
     * distributed systems spread through it rather than bunched. The list is treated as a
     * loop, because a mix may start anywhere in it, so the last entry must also differ from
     * the first. Its length is the number of rows on the page.
     */
    pattern: [
      'distsys', 'ideas', 'news', 'science', 'distsys', 'progress', 'engineering', 'ideas',
      'news', 'science', 'distsys', 'progress', 'explore', 'ideas', 'distsys', 'science',
      'news', 'ideas', 'engineering', 'progress',
    ] as const satisfies readonly Flavour[],
    /**
     * Which flavour leads. Consecutive mixes take consecutive entries, and the starting
     * entry moves on every `rotateHours`, so the front page does not always open on the
     * same subject.
     */
    leads: ['distsys', 'ideas', 'engineering', 'science', 'distsys', 'progress'] as const satisfies readonly Flavour[],
  },
  /**
   * How many picks sit in the narrow column beside the lead. The rest continue below in
   * two columns, because a column long enough to hold nineteen rows leaves most of the
   * lead's half of the grid empty.
   */
  columnPicks: 7,

  /**
   * Rows one source may hold in a mix. One is always tried first and this is only reached
   * when a flavour has run out of other sources.
   */
  maxPerSource: 3,

  /**
   * NEWS AND EXPLORE, and why they have seats at all.
   *
   * Ranking by merit is where a feedback loop starts: the profile is built only from what
   * you clicked, and you can only click what the page showed you. Left alone that closes --
   * the ranking narrows, a narrower page produces narrower clicks, and the recommender ends
   * up extremely confident about a shrinking slice of the world.
   *
   * The aggregator lane also cannot win a seat on merit. Measured over the live window when
   * this was added: the best Hacker News item scored 3.6, the best Lobsters item 3.0 and
   * the best Slashdot item 1.5, against 6.9 for the best item on the page.
   */
  news: {
    /**
     * The seat also rotates through each source's top few, not just its single best
     * item. Without this, Slashdot's seat showed the same story every time its turn came
     * round, which is a quota being filled rather than news being read. Six is one per mix
     * plus a spare.
     */
    perSourcePool: 6,
  },

  /**
   * The experimentation window: seats that go to whatever the profile has the least
   * vocabulary for, so there is always something on the page capable of teaching the
   * engine something it does not already believe. Open one and it becomes an ordinary
   * seed, which is how a new subject gets into the fold instead of being locked out for
   * never having been shown.
   */
  explore: {
    /**
     * Novelty is the share of an article's vector weight sitting on terms the profile
     * has no weight for at all -- "how much of this is about something you have never
     * read about". Cosine affinity cannot do this job: over the live window it runs 0.00
     * to 0.13 with a median of 0.02, so filtering for LOW affinity selects nothing in
     * particular. Novelty runs 0.42 to 1.00.
     *
     * It is a GATE, not the ranking. With a young profile novelty saturates -- the median
     * item scores 0.93, because a centroid built from a dozen articles is unfamiliar with
     * nearly everything -- so sorting by it just ranks by how obscure an article's
     * vocabulary is, which is how "v1.33.0-167.2" and "The Utah Teapot" took seats in
     * testing. The pool is ranked by editorial score instead, and novelty decides who is
     * allowed into it.
     */
    minNovelty: 0.75,
    /** Unfamiliar is no excuse for weak: a seat still needs this share of the best score. */
    minScoreRatio: 0.45,
    /**
     * Small on purpose: each rotation starts one further along, and every one of those
     * twenty is an article strong enough to have been a contender anyway. A deeper pool
     * just means the back half of it is filler.
     */
    pool: 20,
  },

  /**
   * How often the news and explore seats, and the leading flavour, move on.
   *
   * Without rotation the experiment is static: the same two unfamiliar articles sit
   * there until they age out of the window, and a seat you have already decided against
   * is a wasted seat. Rotating walks the whole pool past you over a couple of weeks.
   *
   * Epochs are anchored to the Unix epoch, so at twelve hours they fall at 00:00 and
   * 12:00 UTC -- 05:30 and 17:30 in Asia/Colombo, about twenty-five minutes before each
   * ingest run. A rotation therefore lands next to a new batch of articles rather than
   * reshuffling a page you are halfway through reading.
   *
   * This is the only time-dependent thing here besides recency decay, and it is
   * deterministic in the same way: the page is a pure function of the window and the
   * clock, so every render inside the same twelve hours is identical.
   */
  rotateHours: 12,

  /**
   * News and explore seats are filled in rotation order rather than by score, so they skip
   * maximal marginal relevance -- and nothing else stops two of them spending their slots
   * on the same story. They did exactly that on the first run, when Slashdot and Hacker
   * News both carried the same Jensen Huang headline. Above this cosine to anything already
   * in the mix, a seat moves down to the next story.
   */
  maxSeatSimilarity: 0.35,

  /**
   * Posts a magazine makes about itself: issue announcements, gift subscriptions, calls for
   * pitches, fundraisers, link lists, event listings. They are never recommended, but they stay in their own
   * lanes, because this is a judgement about the front page and not about storage.
   *
   * It matters most in a small lane. Two sources feed `progress`, so every post they publish
   * gets a seat unless something says otherwise. Matched against titles only, and only in the
   * wider lanes, so each pattern has to be something an essay would not be called.
   */
  housekeeping: [
    /^issue #?\d+\b/i,
    /^give the gift of\b|\bgift subscriptions?\b/i,
    /^(?:submit (?:an?|your)|write for us|pitch us|call for (?:submissions|pitches|entries))\b/i,
    /\bour\b.*\bfundrais(?:er|ing)\b/i,
    /^weekly links\b/i,
    /^event:/i,
  ] as readonly RegExp[],
  /**
   * The same, for series whose titles give nothing away. The Transmitter's year-end "Best of"
   * is a dozen short blurbs titled only with the contributor's name.
   */
  housekeepingUrls: [/\/best-of-[\w-]*\d{4}\//i] as readonly RegExp[],

  /** "Because you saved X" blocks. */
  because: {
    seeds: 2,
    items: 4,
    /**
     * Nearest neighbours of one article are very often four posts from the same vendor
     * blog -- it writes about one subject all week, so its posts are each other's closest
     * matches. Capping the block keeps it a recommendation rather than a feed.
     */
    maxPerSource: 2,
    /** Under this cosine there is no honest "because", so the block is dropped. */
    minSimilarity: 0.07,
  },

  /** Strong, still unread, and about to be deleted by the 30-day prune. */
  leavingSoon: {
    withinDays: 5,
    count: 6,
  },

  /** Terms shown in the profile strip, so the engine's state is always visible. */
  profileTerms: 9,
} as const;
