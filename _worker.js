// The Worker behind socialshields.org. It serves the static files of this repository and answers one address of
// its own, GET /api/latest: the automatic half of the homepage's "Latest" cards.
//
// /api/latest collects tech headlines from News Hub, recent high-star repositories from GitHub and two research papers
// from the Knowledge Graph, and returns them as one list. The hand-written half (research topics, more papers,
// student posts) lives in /latest.json and never passes here.
//
// The answer also carries `tips`: knowledge points from the Knowledge Base, { title, url, text }, for the sheep's
// speech bubble.
//
// Each item: { type, title, url, meta, note, time }. `type` is "news", "github" or "research"; `time` is an ISO date
// in UTC, or null; `note` is a short closing remark shown in place of the item's age.
// The answer is kept at the edge for ten minutes, so visitors do not each reach the upstream services.
//
// Optional setting (Cloudflare → this Worker → Settings → Variables and Secrets): GITHUB_TOKEN, a token with no scopes, which lifts
// GitHub's limit for anonymous searches.

const NEWS_URL = "https://hub.socialshields.org/api/latest?category=tech&language=en&limit=8";
const GITHUB_DAYS = 30;      // a repository counts as recent for this long
const GITHUB_MIN_STARS = 100;
const GITHUB_COUNT = 6;
const GRAPH_URL = "https://kg.socialshields.org/graph.json";
const PAPER_COUNT = 2;       // research papers per answer, drawn afresh each time the answer is rebuilt
const PAPER_YEARS = 5;       // drawn from papers this recent, when there are enough of them
const TIP_COUNT = 12;        // knowledge points per answer, for the speech bubble
const TIP_LENGTH = 118;      // title plus sentence, in characters: what fits the bubble in four lines
// A knowledge point's sentence says why it matters to a student. Ones that talk about the course itself (the exam,
// the labs, the textbook) are left out: the bubble speaks to any visitor.
const TIP_SKIP = /exam|course|module|quiz|asked|tested|midterm|lecture|chapter|textbook|grade|syllabus|\bclass\b|\blabs?\b|homework|assignment|matching|\bfinal\b|\btest\b/i;
const TTL = 600;             // seconds, when every source answered
const BROWSER_TTL = 60;      // seconds a browser may reuse the answer
const TTL_PARTIAL = 60;      // seconds, when one failed: try again soon
const TIMEOUT = 8000;        // ms for each upstream request

async function getJson(url, headers) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok) throw new Error(`${new URL(url).hostname} answered ${res.status}`);
  return res.json();
}

const isWebUrl = (u) => typeof u === "string" && /^https?:\/\//i.test(u);

async function getNews() {
  const data = await getJson(NEWS_URL, { Accept: "application/json", "User-Agent": "SocialShields-Home/1.0" });
  return (data.results || [])
    .filter((a) => a.title && isWebUrl(a.url))
    .map((a) => ({
      type: "news",
      title: a.title,
      url: a.url,
      meta: a.source_name || "",
      // News Hub gives UTC times without a zone mark.
      time: a.published_at ? a.published_at.replace(/(Z|[+-]\d\d:\d\d)?$/, "Z") : null,
    }));
}

function stars(n) {
  return n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(/\.0$/, "") + "k" : String(n);
}

async function getGithub(env) {
  const since = new Date(Date.now() - GITHUB_DAYS * 864e5).toISOString().slice(0, 10);
  const q = encodeURIComponent(`created:>${since} stars:>${GITHUB_MIN_STARS}`);
  const data = await getJson(
    `https://api.github.com/search/repositories?q=${q}&sort=stars&order=desc&per_page=${GITHUB_COUNT}`,
    {
      Accept: "application/vnd.github+json",
      "User-Agent": "SocialShields-Home/1.0",
      ...(env.GITHUB_TOKEN ? { Authorization: `Bearer ${env.GITHUB_TOKEN}` } : {}),
    },
  );
  return (data.items || [])
    .filter((r) => r.full_name && isWebUrl(r.html_url))
    .map((r) => ({
      type: "github",
      title: r.description ? `${r.full_name}: ${r.description}` : r.full_name,
      url: r.html_url,
      meta: [`★ ${stars(r.stargazers_count)}`, r.language].filter(Boolean).join(" · "),
      time: r.created_at || null,
    }));
}

const getGraph = () => getJson(GRAPH_URL, { Accept: "application/json", "User-Agent": "SocialShields-Home/1.0" });

function shuffle(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

// Research papers from the Knowledge Graph: the papers the knowledge base explains, each filed under a research
// topic. Each answer carries two, picked at random from the recent ones, so the cards change through the day.
// The link opens the page that explains the paper.
function getPapers(graph) {
  const all = (graph.nodes || []).filter((n) => n.type === "article" && n.kind === "research" && n.title && isWebUrl(n.url));
  const recent = all.filter((n) => n.year >= new Date().getUTCFullYear() - PAPER_YEARS + 1);
  return shuffle(recent.length >= PAPER_COUNT ? recent : all).slice(0, PAPER_COUNT).map((n) => ({
    type: "research",
    title: n.title,
    url: n.url,
    meta: "Research",
    note: [n.venue, n.year].filter(Boolean).join(" "),
    time: null,
  }));
}

// Knowledge points for the speech bubble: a title and one plain sentence, short enough for the bubble. The link
// opens the point on its course's knowledge map.
function getTips(graph) {
  const points = (graph.nodes || []).filter((n) => n.type === "concept" && n.title && n.summary && isWebUrl(n.url)
    && n.title.length + n.summary.length <= TIP_LENGTH && !TIP_SKIP.test(n.title + " " + n.summary));
  return shuffle(points).slice(0, TIP_COUNT).map((n) => ({ title: n.title, url: n.url, text: n.summary }));
}

async function latest(request, env, ctx) {
  const cache = caches.default;
  const key = new Request(new URL("/api/latest", request.url).toString());
  const hit = await cache.match(key);
  // A kept answer goes out with our own browser time: left alone, the zone's "Browser Cache TTL" setting stretches
  // it to hours, and a visitor's browser would then show the same cards all afternoon.
  if (hit) {
    const res = new Response(hit.body, hit);
    res.headers.set("Cache-Control", `public, max-age=${BROWSER_TTL}`);
    return res;
  }

  const graph = getGraph();
  const sources = await Promise.allSettled([getNews(), getGithub(env), graph.then(getPapers)]);
  const tips = await graph.then(getTips, () => []);
  const items = sources.flatMap((s) => (s.status === "fulfilled" ? s.value : []));
  const complete = sources.every((s) => s.status === "fulfilled");
  sources.forEach((s) => { if (s.status === "rejected") console.warn("latest:", s.reason && s.reason.message); });

  const res = new Response(JSON.stringify({ items, tips }), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      // The edge keeps the answer for the full time (s-maxage); a visitor's browser only for a minute, so a page
      // that asks again gets what the edge has now and not its own older copy.
      "Cache-Control": items.length ? `public, max-age=${BROWSER_TTL}, s-maxage=${complete ? TTL : TTL_PARTIAL}` : "no-store",
    },
  });
  if (items.length) ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/api/latest") {
      if (request.method !== "GET") return new Response("Method not allowed", { status: 405, headers: { Allow: "GET" } });
      return latest(request, env, ctx);
    }
    return env.ASSETS.fetch(request);
  },
};
