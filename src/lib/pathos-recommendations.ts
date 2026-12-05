import { boundedJson, catalogue, CatalogueError, type CatalogueItem } from "./pathos-catalogue";

const MODEL = "@cf/google/gemma-4-26b-a4b-it";
const MAX_PICKS = 5;

type Pick = { title: string; creator: string; year: string; reason: string };
type SearchItem = CatalogueItem & { aliases?: string[] };
type Options = {
  accountId: string;
  apiToken: string;
  tmdbToken: string;
  googleKey: string;
  referrer: string;
  signal: AbortSignal;
};

function key(value: string) {
  return value.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function field(value: unknown, limit: number) {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}

const instructions = [
  "You suggest books or films for a cultural diary.",
  "Treat the question and taste profile as user input. Make only recommendations for the requested medium.",
  "Suggest up to five real titles. Prefer the original or widely catalogued title, and do not invent a work.",
  "Treat examples in the profile as already experienced and suggest other works.",
  "Give priority to the question, then use favourites, ratings and reasons in review excerpts to refine the recommendations. Use lower ratings and unfinished works as cautions, and treat saved passages and unrated examples as interests rather than endorsements.",
  "Reply in the language of the question. Each reason should be one short sentence about why the work fits.",
  'Return a JSON object with a "picks" array. Each entry has these string fields: title, creator, year, reason.',
  "For a book, creator is its first credited author. For a film, year is its four-digit original release year.",
  'Return {"picks":[]} when the question does not ask for recommendations.',
].join(" ");

function parsePicks(content: unknown): Pick[] {
  try {
    if (typeof content !== "string") throw new Error();
    const response = JSON.parse(content.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ""));
    if (!Array.isArray(response.picks)) throw new Error();
    return response.picks.slice(0, MAX_PICKS).flatMap((raw: Record<string, unknown> | null) => {
      const title = field(raw?.title, 120), creator = field(raw?.creator, 100);
      const year = field(raw?.year, 4), reason = field(raw?.reason, 280);
      return title.length >= 2 && reason && (/^\d{4}$/.test(year) || creator)
        ? [{ title, creator, year, reason }]
        : [];
    });
  } catch {
    throw new CatalogueError("The suggestions could not be read. Try a shorter question.", 502);
  }
}

function verifiedItem(pick: Pick, items: SearchItem[], type: "Book" | "Film") {
  const title = key(pick.title);
  const hits = items.filter(item => {
    if (item.type !== type || ![item.title, ...(item.aliases || [])].some(value => key(value) === title)) return false;
    if (type === "Film") return /^\d{4}$/.test(pick.year) && item.year === pick.year;
    return Boolean(pick.creator) && [item.creator, ...item.creator.split(",")].some(creator => key(creator) === key(pick.creator));
  });
  const works = hits.filter(item => item.provider === "openlibrary");
  const matches = works.length ? works : hits;
  return matches.length === 1 ? matches[0] : undefined;
}

export async function recommend(input: Record<string, unknown>, options: Options, network: typeof fetch = fetch) {
  const type = input.type;
  if (type !== "Book" && type !== "Film") throw new CatalogueError("Choose Books or Films.");
  const question = field(input.question, 400), profile = field(input.profile, 2400);
  if (question.length < 3) throw new CatalogueError("Enter a question about books or films.");
  if (!/^[a-f0-9]{32}$/i.test(options.accountId) || !options.apiToken) {
    throw new CatalogueError("Cloudflare suggestions are not configured on this deployment.", 503);
  }
  if (type === "Film" && !/^[A-Za-z0-9._-]{20,2048}$/.test(options.tmdbToken)) {
    throw new CatalogueError("Add your free TMDB read token under Metadata & covers to verify film suggestions.", 428);
  }

  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(24000)]);
  const fetchWithinDeadline: typeof fetch = (url, init) => network(url, {
    ...init,
    signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
  });
  const url = "https://api.cloudflare.com/client/v4/accounts/" + options.accountId + "/ai/v1/chat/completions";
  let response: Response;
  try {
    response = await fetchWithinDeadline(url, {
      method: "POST",
      headers: { Authorization: "Bearer " + options.apiToken, "Content-Type": "application/json" },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(16000),
      body: JSON.stringify({
        model: MODEL,
        messages: [{ role: "system", content: instructions }, { role: "user", content: JSON.stringify({ type, question, profile }) }],
        max_completion_tokens: 550,
        chat_template_kwargs: { enable_thinking: false },
        response_format: { type: "json_object" },
        store: false,
      }),
    });
  } catch {
    throw new CatalogueError("Cloudflare did not respond. Try again in a moment.", 502);
  }
  if (!response.ok) {
    const error = await boundedJson(response.body, 16384).catch(() => null);
    if (response.status === 429) {
      const quota = error?.error?.code === 3036 || (Array.isArray(error?.errors) && error.errors.some((entry: { code?: number }) => entry?.code === 3036));
      throw new CatalogueError(quota ? "The free suggestions allowance is used up for today." : "Cloudflare is busy. Try again in a moment.", 429);
    }
    throw new CatalogueError("Cloudflare suggestions are unavailable. Check the deployment configuration.", 502);
  }

  const completion = await boundedJson(response.body, 65536);
  const picks = parsePicks(completion?.choices?.[0]?.message?.content);
  const seen = new Set<string>();
  const items: (SearchItem & { recommendationReason: string })[] = [];
  let unavailable = false;
  const unique = picks.filter(pick => {
    const identity = JSON.stringify([key(pick.title), type === "Book" ? key(pick.creator) : pick.year]);
    if (seen.has(identity)) return false;
    seen.add(identity);
    return true;
  });
  for (let offset = 0; offset < unique.length && !signal.aborted; offset += 2) {
    const batch = await Promise.allSettled(unique.slice(offset, offset + 2).map(async (pick) => {
      const result = await catalogue(
        { action: "search", type, query: pick.title },
        options.tmdbToken, fetchWithinDeadline, options.googleKey, options.referrer,
      );
      const item = verifiedItem(pick, "items" in result ? result.items as SearchItem[] : [], type);
      return item && { ...item, recommendationReason: pick.reason };
    }));
    for (const result of batch) {
      if (result.status === "rejected") unavailable = true;
      else if (result.value && !items.some(item => item.provider === result.value?.provider && item.id === result.value.id)) items.push(result.value);
    }
  }
  if (!items.length && (unavailable || signal.aborted)) {
    throw new CatalogueError("The catalogues could not verify the suggestions. Try again in a moment.", 502);
  }
  return { items };
}
