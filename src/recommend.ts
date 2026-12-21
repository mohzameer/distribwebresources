/**
 * The recommender: TF-IDF over the window, a Rocchio taste profile from what you opened
 * and kept, and maximal marginal relevance for diversity. No model, no API, no AI.
 *
 * It runs in TypeScript over the rows `getWindow()` already loaded, for the same reason
 * lane ranking does: a thousand documents is a sub-millisecond job, and keeping it out of
 * SQL means retuning `config/recommend.ts` needs no migration and no duplicated logic.
 *
 * Everything here is deterministic and inspectable, which is what lets every row on the
 * page say why it is there.
 *
 * The page is several complete mixes rather than one ranking. Each seat belongs to a
 * flavour -- distributed systems, essays, science, news -- and articles compete only within
 * their own, so engineering and everything else alternate down the page. The `mixes` block
 * in `config/recommend.ts` is the argument for why.
 */
import { SCORING, TOPIC_LABELS, isWider } from '../config/scoring';
import { FLAVOUR_TOPICS, RECOMMEND, type Flavour } from '../config/recommend';
import { RETENTION } from '../config/retention';
import type { Item } from './lanes';
import { normalizeTitle } from './ingest/normalize';

/** A document as a sparse, L2-normalized TF-IDF vector: stem -> weight. */
export type Vector = Map<string, number>;

/**
 * Function words plus the handful of words every feed headline contains ("introducing",
 * "announcing", "new"). IDF would discount these anyway; removing them keeps them out of
 * the human-readable explanations, which is the real reason they are here.
 */
const STOPWORDS = new Set(
  `a about above after all also an and any are as at be been before being below best but by
   can could did do does doing done down during each else even every few for from further
   get gets got had has have having he her here hers him his how i if in into is it its
   just like made make makes making many may me might more most much must my need needs no
   nor not now of off on once one only onto or other our out over own per said same see
   she should since so some such than that the their them then there these they this those
   through to too under until up upon us use used uses using very was way we well were what
   when where which while who whom why will with within without would you your
   announcing announces announcement available blog guide introducing news post posts
   release released series update updates version week`
    .trim()
    .split(/\s+/),
);

const WORD = /[a-z0-9][a-z0-9.+#]*/g;

/** Words, lowercased, with trailing punctuation shed. Keeps "s3", "node.js", "ec2". */
export function tokenize(text: string): string[] {
  const out: string[] = [];
  for (const match of text.toLowerCase().matchAll(WORD)) {
    const token = match[0].replace(/[.+#]+$/, '');
    if (token.length < RECOMMEND.minTokenLength) continue;
    if (/^\d+$/.test(token)) continue; // bare numbers: years, counts, versions
    if (STOPWORDS.has(token)) continue;
    out.push(token);
  }
  return out;
}

/**
 * A deliberately crude suffix stripper. It only has to be *consistent* -- "shards" and
 * "sharding" landing on the same key is the entire job, and a real Porter stemmer would
 * add a dependency to do the same thing to engineering vocabulary.
 */
export function stem(token: string): string {
  if (/\d/.test(token)) return token; // s3, ec2, k8s, http2
  if (token.length > 4 && token.endsWith('ies')) return `${token.slice(0, -3)}y`;
  if (token.length > 5 && token.endsWith('ing')) return token.slice(0, -3);
  if (token.length > 5 && token.endsWith('ed')) return token.slice(0, -2);
  if (token.length > 4 && token.endsWith('es') && !token.endsWith('ses')) return token.slice(0, -1);
  if (token.length > 3 && token.endsWith('s') && !/(?:ss|us|is)$/.test(token)) return token.slice(0, -1);
  return token;
}

export type Corpus = {
  /** stem -> inverse document frequency over the whole window. */
  idf: Map<string, number>;
  /** stem -> the commonest surface form, so explanations read as English. */
  surface: Map<string, string>;
  /** item id -> normalized vector. */
  vectors: Map<string, Vector>;
  size: number;
};

function normalize(tf: Map<string, number>, idf: Map<string, number>): Vector {
  const vector: Vector = new Map();
  let sumSquares = 0;
  for (const [term, count] of tf) {
    // Sublinear TF: the fifth mention of "kubernetes" says much less than the first.
    const weight = (1 + Math.log(count)) * (idf.get(term) ?? 0);
    if (weight <= 0) continue;
    vector.set(term, weight);
    sumSquares += weight * weight;
  }
  const length = Math.sqrt(sumSquares);
  if (length > 0) for (const [term, weight] of vector) vector.set(term, weight / length);
  return vector;
}

/**
 * Vectorize every item once. IDF is computed over exactly the documents we hold, which is
 * what makes "distributed" an unremarkable word here and "fencing" a loud one -- the
 * corpus is already narrow, so the statistics do the topic-spotting for free.
 */
export function buildCorpus(items: Item[]): Corpus {
  const docs = new Map<string, Map<string, number>>();
  const documentFreq = new Map<string, number>();
  const forms = new Map<string, Map<string, number>>();

  for (const item of items) {
    if (docs.has(item.id)) continue;
    const tf = new Map<string, number>();
    const add = (text: string, weight: number) => {
      for (const token of tokenize(text)) {
        const key = stem(token);
        tf.set(key, (tf.get(key) ?? 0) + weight);
        let seen = forms.get(key);
        if (!seen) forms.set(key, (seen = new Map()));
        seen.set(token, (seen.get(token) ?? 0) + 1);
      }
    };
    add(item.title, RECOMMEND.titleWeight);
    if (item.summary) add(item.summary, RECOMMEND.summaryWeight);
    docs.set(item.id, tf);
    for (const term of tf.keys()) documentFreq.set(term, (documentFreq.get(term) ?? 0) + 1);
  }

  const size = docs.size;
  const idf = new Map<string, number>();
  for (const [term, df] of documentFreq) idf.set(term, Math.log(1 + size / df));

  const surface = new Map<string, string>();
  for (const [key, seen] of forms) {
    let best = key;
    let bestCount = -1;
    for (const [form, count] of seen) {
      if (count > bestCount || (count === bestCount && form.length < best.length)) {
        best = form;
        bestCount = count;
      }
    }
    surface.set(key, best);
  }

  const vectors = new Map<string, Vector>();
  for (const [id, tf] of docs) vectors.set(id, normalize(tf, idf));

  return { idf, surface, vectors, size };
}

/** Both vectors are unit length, so the dot product *is* the cosine. */
export function cosine(a: Vector, b: Vector): number {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let dot = 0;
  for (const [term, weight] of small) {
    const other = large.get(term);
    if (other !== undefined) dot += weight * other;
  }
  return dot;
}

/** The terms two vectors actually share, strongest first, as readable words. */
function sharedTerms(a: Vector, b: Vector, corpus: Corpus, count: number): string[] {
  const scored: [string, number][] = [];
  for (const [term, weight] of a) {
    const other = b.get(term);
    if (other !== undefined) scored.push([term, weight * other]);
  }
  scored.sort((x, y) => y[1] - x[1]);
  return scored.slice(0, count).map(([term]) => corpus.surface.get(term) ?? term);
}

/**
 * How much of an article the profile has no vocabulary for at all: the share of its
 * squared vector weight sitting on terms the centroid has never seen. Vectors are unit
 * length, so this is 0 when every term is familiar and 1 when none of them is.
 *
 * This is the exploration signal, and it exists because cosine affinity cannot do the
 * job. Over a thousand-item window the affinities run 0.00 to 0.13 with a median of
 * 0.02, so "low affinity" is true of almost everything and selects nothing in
 * particular. Novelty over the same window runs 0.42 to 1.00.
 */
export function novelty(vector: Vector, profile: Vector): number {
  if (profile.size === 0) return 1;
  let familiar = 0;
  for (const [term, weight] of vector) if (profile.has(term)) familiar += weight * weight;
  return Math.max(0, Math.min(1, 1 - familiar));
}

/** Which rotation window a timestamp falls in. */
function epochOf(now: number, hours: number): number {
  return Math.floor(now / (hours * 3_600_000));
}

/** The same list, starting `by` places along and wrapping round. */
function rotated<T>(list: readonly T[], by: number): T[] {
  const start = list.length > 0 ? by % list.length : 0;
  return [...list.slice(start), ...list.slice(0, start)];
}

export type Profile = {
  vector: Vector;
  seedCount: number;
  savedCount: number;
  readCount: number;
  /** 0..1 -- how far the feedback has got towards `confidenceSeeds`. */
  confidence: number;
  terms: string[];
};

/**
 * Rocchio, positive examples only. The centroid of what you kept and opened IS the
 * profile; there is nothing to train.
 *
 * Negative examples are deliberately absent. The obvious implicit negative -- "shown on
 * the front page and never clicked" -- needs an impression log, which this site has no
 * way to write: the homepage is served from the ISR cache and touches Postgres zero
 * times. The ingest job could snapshot what each edition showed, and that is the honest
 * way to add negatives later.
 */
export function buildProfile(corpus: Corpus, saved: Item[], read: Item[]): Profile {
  const seeds: { item: Item; weight: number }[] = [];
  const seen = new Set<string>();
  for (const item of saved) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    seeds.push({ item, weight: RECOMMEND.savedSeedWeight });
  }
  for (const item of read) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    seeds.push({ item, weight: RECOMMEND.readSeedWeight });
  }

  const used = seeds.slice(0, RECOMMEND.maxProfileSeeds);
  const centroid: Vector = new Map();
  for (const { item, weight } of used) {
    const vector = corpus.vectors.get(item.id);
    if (!vector) continue;
    for (const [term, value] of vector) centroid.set(term, (centroid.get(term) ?? 0) + value * weight);
  }

  let sumSquares = 0;
  for (const value of centroid.values()) sumSquares += value * value;
  const length = Math.sqrt(sumSquares);
  if (length > 0) for (const [term, value] of centroid) centroid.set(term, value / length);

  const terms = [...centroid.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, RECOMMEND.profileTerms)
    .map(([term]) => corpus.surface.get(term) ?? term);

  return {
    vector: centroid,
    seedCount: used.length,
    savedCount: used.filter((s) => s.weight === RECOMMEND.savedSeedWeight).length,
    readCount: used.filter((s) => s.weight === RECOMMEND.readSeedWeight).length,
    confidence: Math.min(1, used.length / RECOMMEND.confidenceSeeds),
    terms,
  };
}

/** Why a row is on the page. Rendered verbatim as a chip, so it has to be true. */
export type Reason =
  | { kind: 'affinity'; terms: string[] }
  | { kind: 'similar'; terms: string[] }
  | { kind: 'editorial'; label: string }
  /** An essay, science or progress seat: the chip names the lane. */
  | { kind: 'wider'; label: string }
  /** Here on the news quota, not on merit. */
  | { kind: 'news'; label: string }
  /** Here because the profile knows nothing about it. */
  | { kind: 'explore'; label: string };

export type Pick = { item: Item; score: number; affinity: number; reason: Reason };

/** A pick on the page, with the flavour whose seat it holds. */
export type SeatedPick = Pick & { flavour: Flavour };

/** An item with its merit score, before a reason is attached. */
type Entry = { item: Item; score: number; affinity: number };

/** An entry that has been given a seat. */
type Seated = Entry & { flavour: Flavour };

export type Recommendations = {
  /** Complete editions, strongest first, sharing no article. Row 0 of each is its lead. */
  mixes: SeatedPick[][];
  /**
   * Spare picks the page ships but does not show, so the rotate button can replace a row
   * client-side. Drawn with every mix counted as competition, so a spare is unlikely to
   * repeat a row it might be swapped in beside.
   */
  bench: SeatedPick[];
  because: { seed: Item; items: Pick[] }[];
  leavingSoon: Item[];
  profile: Profile;
  candidates: number;
  /** When the news and explore seats next move on, so the page can say so out loud. */
  rotation: { hours: number; nextAt: Date };
};

/**
 * The fallback explanation, for when the profile had nothing to say. Every one of these
 * is a fact about the item that is already on the page somewhere, which is the point: the
 * chip never claims a personal reason that does not exist.
 */
function editorialReason(item: Item): Reason {
  if (item.hnPoints !== null && item.hnPoints >= 100) {
    return { kind: 'editorial', label: `${item.hnPoints} points on HN` };
  }
  if ((SCORING.sourceWeight[item.sourceId] ?? 0) >= 2) {
    return { kind: 'editorial', label: `${item.sourceName} rates highly` };
  }
  return { kind: 'editorial', label: TOPIC_LABELS[item.topic] ?? item.topic };
}

/** A magazine's post about itself rather than an article: see the note in the config. */
function isHousekeeping(item: Item): boolean {
  return (
    isWider(item.topic) &&
    (RECOMMEND.housekeeping.some((re) => re.test(item.title)) ||
      RECOMMEND.housekeepingUrls.some((re) => re.test(item.url)))
  );
}

/**
 * Articles that repeat a headline published elsewhere first. Magazines syndicate each
 * other's pieces under their own URLs (Nautilus reposts Knowable), so ingest, which merges
 * by GUID and URL, keeps both. The earliest copy stays; the rest are hidden, and so is
 * every copy of something you have already read or saved.
 */
function laterCopies(window: Item[], saved: Item[]): Set<string> {
  const later = new Set<string>();
  const first = new Map<string, Item>();
  const done = new Set<string>();
  for (const item of saved) done.add(normalizeTitle(item.title));
  for (const item of window) {
    const key = normalizeTitle(item.title);
    if (key.length < 12) continue; // too short to be sure it is the same article
    if (item.readAt !== null || item.savedAt !== null) done.add(key);
    const seen = first.get(key);
    if (!seen) first.set(key, item);
    else if (item.publishedAt < seen.publishedAt) {
      later.add(seen.id);
      first.set(key, item);
    } else later.add(item.id);
  }
  for (const item of window) {
    if (item.readAt === null && item.savedAt === null && done.has(normalizeTitle(item.title))) {
      later.add(item.id);
    }
  }
  return later;
}

/** Every unread article, sorted into the flavour whose seats it may fill. */
type Pools = Record<Flavour, Entry[]>;

/** Flavours filled in list order, because their order already encodes the rotation. */
const IN_ORDER: ReadonlySet<Flavour> = new Set<Flavour>(['news', 'explore']);

/**
 * The aggregator shortlist: each source's best few, rotated within itself every epoch so a
 * seat shows that source's news rather than its one highest-scoring story over and over.
 * The one-per-source rule in `drawSeats` then shares the seats between the sources.
 */
function newsPool(entries: Entry[], epoch: number): Entry[] {
  const bySource = new Map<string, Entry[]>();
  for (const entry of entries) {
    const list = bySource.get(entry.item.sourceId);
    if (list) list.push(entry);
    else bySource.set(entry.item.sourceId, [entry]);
  }
  // Sorted so the rotation is a function of the clock alone, never of row order.
  const sources = rotated([...bySource.keys()].sort(), epoch);
  return sources.flatMap((source) =>
    rotated((bySource.get(source) ?? []).slice(0, RECOMMEND.news.perSourcePool), epoch),
  );
}

/**
 * The experimentation window: the strongest engineering articles the profile has no
 * vocabulary for, rotated so the reader eventually sees the whole pool.
 */
function explorePool(entries: Entry[], corpus: Corpus, profile: Profile, epoch: number): Entry[] {
  const best = Math.max(0, ...entries.map((entry) => entry.item.renderScore));
  const pool = entries
    .filter((entry) => {
      if (entry.item.renderScore < best * RECOMMEND.explore.minScoreRatio) return false;
      const vector = corpus.vectors.get(entry.item.id);
      return !vector || novelty(vector, profile.vector) >= RECOMMEND.explore.minNovelty;
    })
    // Ranked by editorial score, GATED on novelty -- see the note in the config. An
    // unfamiliar subject still has to arrive attached to an article worth reading.
    .sort((a, b) => b.item.renderScore - a.item.renderScore)
    .slice(0, RECOMMEND.explore.pool);
  return rotated(pool, epoch);
}

function buildPools(scored: Entry[], corpus: Corpus, profile: Profile, epoch: number): Pools {
  const from = (flavour: Flavour) =>
    scored.filter((entry) => FLAVOUR_TOPICS[flavour].includes(entry.item.topic));
  const top = (flavour: Flavour) => from(flavour).slice(0, RECOMMEND.candidatePool);
  return {
    distsys: top('distsys'),
    engineering: top('engineering'),
    ideas: top('ideas'),
    science: top('science'),
    progress: top('progress'),
    news: newsPool(from('news'), epoch),
    explore: explorePool(from('explore'), corpus, profile, epoch),
  };
}

/**
 * Where a seat goes when its own flavour has run dry: the nearest relatives first, so a
 * shortage of science becomes another essay before it becomes another AWS post.
 */
function fallbacks(flavour: Flavour): Flavour[] {
  const wider: Flavour[] = ['ideas', 'science', 'progress'];
  const tech: Flavour[] = ['engineering', 'distsys', 'news'];
  const order = wider.includes(flavour) ? [...wider, ...tech] : [...tech, ...wider];
  return [flavour, ...order.filter((other) => other !== flavour)];
}

/**
 * Fill one run of seats, taking articles out of circulation as it goes.
 *
 * Within a flavour this is maximal marginal relevance: the best blend of score and
 * dissimilarity to everything already in the run. Relevance is measured against the best
 * article of that flavour, not of the page, so a flat-scoring lane is ordered by its own
 * standards. Five write-ups of one outage have near-identical vectors, so the first one
 * chosen suppresses the rest without any rule naming the event.
 *
 * Two preferences come before the score. A source already in the run waits until the
 * flavour has no other source to offer, and a flavour spanning several lanes takes from
 * whichever of them the run has used least.
 */
function drawSeats(
  pattern: readonly Flavour[],
  pools: Pools,
  corpus: Corpus,
  taken: Set<string>,
  against: Entry[] = [],
): Seated[] {
  const seats: Seated[] = [];
  const perSource = new Map<string, number>();
  const perTopic = new Map<string, number>();

  // Similarity to the nearest thing already seated, kept up to date as seats fill rather
  // than recomputed per candidate per seat.
  const everyone = new Map(Object.values(pools).flat().map((entry) => [entry.item.id, entry]));
  const closest = new Map<string, number>();
  const compare = (entry: Entry) => {
    const vector = corpus.vectors.get(entry.item.id);
    if (!vector) return;
    for (const id of everyone.keys()) {
      if (taken.has(id)) continue;
      const other = corpus.vectors.get(id);
      const similarity = other ? cosine(vector, other) : 0;
      if (similarity > (closest.get(id) ?? 0)) closest.set(id, similarity);
    }
  };
  against.forEach(compare);

  const choose = (flavour: Flavour): Entry | null => {
    const pool = pools[flavour];
    const best = pool[0]?.score ?? 1;
    for (let cap = 1; cap <= RECOMMEND.maxPerSource; cap++) {
      const open = pool.filter(
        ({ item }) =>
          !taken.has(item.id) &&
          (perSource.get(item.sourceId) ?? 0) < cap &&
          // These skip the scoring below, so near-duplicates have to be refused outright.
          (!IN_ORDER.has(flavour) || (closest.get(item.id) ?? 0) < RECOMMEND.maxSeatSimilarity),
      );
      const used = ({ item }: Entry) => perTopic.get(item.topic) ?? 0;
      const least = Math.min(...open.map(used));
      const eligible = open.filter((entry) => used(entry) === least);
      if (eligible.length === 0) continue;
      if (IN_ORDER.has(flavour)) return eligible[0]!;

      let winner: Entry | null = null;
      let winnerValue = -Infinity;
      for (const entry of eligible) {
        const relevance = best > 0 ? entry.score / best : 0;
        const value =
          RECOMMEND.lambda * relevance - (1 - RECOMMEND.lambda) * (closest.get(entry.item.id) ?? 0);
        if (value > winnerValue) {
          winnerValue = value;
          winner = entry;
        }
      }
      return winner;
    }
    return null;
  };

  for (const wanted of pattern) {
    for (const flavour of fallbacks(wanted)) {
      const entry = choose(flavour);
      if (!entry) continue;
      taken.add(entry.item.id);
      perSource.set(entry.item.sourceId, (perSource.get(entry.item.sourceId) ?? 0) + 1);
      perTopic.set(entry.item.topic, (perTopic.get(entry.item.topic) ?? 0) + 1);
      compare(entry);
      seats.push({ ...entry, flavour });
      break;
    }
  }
  return seats;
}

/**
 * Every mix the refresh button steps through, strongest first. They share no article. A
 * mix that cannot be filled is dropped rather than shown short, unless it is the only one.
 */
function drawMixes(pools: Pools, corpus: Corpus, taken: Set<string>, epoch: number): Seated[][] {
  const { count, pattern, leads } = RECOMMEND.mixes;
  const mixes: Seated[][] = [];
  for (let n = 0; n < count; n++) {
    const lead = leads[(epoch + n) % leads.length]!;
    const seats = drawSeats(rotated<Flavour>(pattern, pattern.indexOf(lead)), pools, corpus, taken);
    if (seats.length === pattern.length || (n === 0 && seats.length > 0)) {
      mixes.push(seats);
      continue;
    }
    // Hand the leftovers back, so they can still be spares.
    for (const seat of seats) taken.delete(seat.item.id);
    break;
  }
  return mixes;
}

/**
 * The whole front page, in one pass.
 *
 * `window` is the 30-day render window; `saved` is every saved article, which may reach
 * back further than the window because saved items are exempt from the prune. Saved items
 * are therefore seeds for the profile but never candidates -- you have already dealt with
 * them.
 */
export function recommend(window: Item[], saved: Item[], now = Date.now()): Recommendations {
  const corpus = buildCorpus([...window, ...saved]);
  const read = window.filter((i) => i.readAt !== null).sort((a, b) => +(b.readAt ?? 0) - +(a.readAt ?? 0));
  const profile = buildProfile(corpus, saved, read);

  const seedIds = new Set(profile.vector.size > 0 ? saved.concat(read).map((i) => i.id) : []);
  const copies = laterCopies(window, saved);
  const candidates = window.filter(
    (i) =>
      i.readAt === null && i.savedAt === null && !seedIds.has(i.id) && !isHousekeeping(i) &&
      !copies.has(i.id),
  );

  const epoch = epochOf(now, RECOMMEND.rotateHours);

  const scored = candidates
    .map((item) => {
      const vector = corpus.vectors.get(item.id);
      const affinity = vector && profile.vector.size > 0 ? cosine(vector, profile.vector) : 0;
      const tilt = 1 + RECOMMEND.affinityBoost * affinity * profile.confidence;
      return { item, score: item.renderScore * tilt, affinity };
    })
    .sort((a, b) => b.score - a.score);

  const explain = (seat: Seated): SeatedPick => {
    const vector = corpus.vectors.get(seat.item.id);
    let reason: Reason;
    if (seat.flavour === 'news') {
      reason = { kind: 'news', label: 'News seat' };
    } else if (seat.flavour === 'explore') {
      const share = vector ? novelty(vector, profile.vector) : 1;
      reason = { kind: 'explore', label: `New ground \u00b7 ${Math.round(share * 100)}%` };
    } else if (isWider(seat.item.topic)) {
      reason = { kind: 'wider', label: TOPIC_LABELS[seat.item.topic] };
    } else if (seat.affinity >= RECOMMEND.minAffinity && vector) {
      reason = { kind: 'affinity', terms: sharedTerms(vector, profile.vector, corpus, 3) };
    } else {
      reason = editorialReason(seat.item);
    }
    return { ...seat, reason };
  };

  const pools = buildPools(scored, corpus, profile, epoch);
  const taken = new Set<string>();
  const seatedMixes = drawMixes(pools, corpus, taken, epoch);
  // One more pattern's worth, so every flavour has a spare to swap like for like.
  const spares = drawSeats(RECOMMEND.mixes.pattern, pools, corpus, taken, seatedMixes.flat());
  const mixes = seatedMixes.map((seats) => seats.map(explain));
  const bench = spares.map(explain);
  // Every mix counts as shown, so nothing below the fold repeats a row after a refresh.
  const shown = new Set(taken);

  // "Because you saved X": nearest neighbours of one article, which is a different and
  // much sharper question than "near your average taste".
  const because: Recommendations['because'] = [];
  const seedsUsed = new Set<string>();
  for (const seed of saved.concat(read)) {
    if (because.length >= RECOMMEND.because.seeds) break;
    // A saved article is usually also a read one, so the two lists overlap.
    if (seedsUsed.has(seed.id)) continue;
    seedsUsed.add(seed.id);
    const seedVector = corpus.vectors.get(seed.id);
    if (!seedVector) continue;

    const ranked = candidates
      .filter((i) => !shown.has(i.id))
      .map((item) => {
        const vector = corpus.vectors.get(item.id);
        return { item, similarity: vector ? cosine(vector, seedVector) : 0, vector };
      })
      .filter((n) => n.similarity >= RECOMMEND.because.minSimilarity)
      .sort((a, b) => b.similarity - a.similarity);

    const perSource = new Map<string, number>();
    const neighbours: typeof ranked = [];
    for (const neighbour of ranked) {
      if (neighbours.length >= RECOMMEND.because.items) break;
      const used = perSource.get(neighbour.item.sourceId) ?? 0;
      if (used >= RECOMMEND.because.maxPerSource) continue;
      perSource.set(neighbour.item.sourceId, used + 1);
      neighbours.push(neighbour);
    }

    if (neighbours.length === 0) continue;
    for (const n of neighbours) shown.add(n.item.id);
    because.push({
      seed,
      items: neighbours.map((n) => ({
        item: n.item,
        score: n.similarity,
        affinity: n.similarity,
        reason: {
          kind: 'similar' as const,
          terms: n.vector ? sharedTerms(n.vector, seedVector, corpus, 3) : [],
        },
      })),
    });
  }

  // Strong, unread, and inside the last few days of its 30-day life. Nothing else on the
  // site surfaces these: recency decay is exactly what buried them.
  const cutoff = now - (RETENTION.itemTtlDays - RECOMMEND.leavingSoon.withinDays) * 86_400_000;
  const usedSources = new Set<string>();
  const leavingSoon: Item[] = [];
  for (const item of [...candidates].sort((a, b) => b.baseScore - a.baseScore)) {
    if (leavingSoon.length >= RECOMMEND.leavingSoon.count) break;
    if (item.publishedAt.getTime() > cutoff) continue;
    if (shown.has(item.id) || usedSources.has(item.sourceId)) continue;
    usedSources.add(item.sourceId);
    leavingSoon.push(item);
  }

  return {
    mixes,
    bench,
    because,
    leavingSoon,
    profile,
    candidates: candidates.length,
    rotation: {
      hours: RECOMMEND.rotateHours,
      nextAt: new Date((epoch + 1) * RECOMMEND.rotateHours * 3_600_000),
    },
  };
}
