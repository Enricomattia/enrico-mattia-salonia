import { boundedJson, catalogue, CatalogueError, requireOwner } from "@/lib/pathos-catalogue";
import { recommend } from "@/lib/pathos-recommendations";
export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow", Vary: "Authorization" };
let active = 0;

export async function POST(request: Request) {
  try {
    await requireOwner(request);
    if (!request.headers.get("content-type")?.startsWith("application/json")) throw new CatalogueError("Send a catalogue query as JSON.", 415);
    if (active >= 2) throw new CatalogueError("Wait for the current lookup to finish.", 429);
    active++;
    try {
      const body = await boundedJson(request.body, 16384, 400);
      const tmdbToken = request.headers.get("x-pathos-tmdb") || process.env.PATHOS_TMDB_TOKEN || "";
      const googleKey = request.headers.get("x-pathos-google-books") || process.env.PATHOS_GOOGLE_BOOKS_KEY || "";
      const referrer = (request.headers.get("origin") || new URL(request.url).origin) + "/";
      const result = body?.action === "recommend"
        ? await recommend(body, {
          accountId: process.env.PATHOS_CLOUDFLARE_ACCOUNT_ID || "",
          apiToken: process.env.PATHOS_CLOUDFLARE_API_TOKEN || "",
          tmdbToken, googleKey, referrer, signal: request.signal,
        })
        : await catalogue(body, tmdbToken, fetch, googleKey, referrer);
      return Response.json(result, { headers });
    }
    finally { active--; }
  } catch (error) {
    return Response.json({ error: error instanceof CatalogueError ? error.message : "Could not look up that work. Please try again." }, { status: error instanceof CatalogueError ? error.status : 502, headers });
  }
}
