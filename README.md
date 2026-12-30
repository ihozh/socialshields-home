# socialshields.org

Homepage for Social Shields. A single static page, `index.html`, with no build step.

- Project icons come from the Iso Icons API at icons.socialshields.org.
- The sheep mascot is rendered by open-bot-avatar (MIT) loaded from jsDelivr; a static SVG fallback is inlined.
- `brand.css` is the shared stylesheet for all `*.socialshields.org` sites, served at https://socialshields.org/brand.css. `STYLE_GUIDE.md` explains the tokens and rules behind it.

## The Latest cards

A row of small cards above the three sections shows what is new, with the kinds mixed: tech headlines,
repositories, research topics, papers and student posts. Four show at a time and the row slides sideways for the
rest, up to sixteen, in a loop, about half of them headlines; left alone, it moves on by one card every four seconds. The row hides itself when it has nothing to show.

- `latest.json` is kept by hand. Add an item to show it: `type` is `topic`, `research` or `student`; `title` and `url`
  are required; `meta` (a short label such as a venue or an author), `note` (a few words shown beside it) and `date` (`2026-12-29`) are optional.
- `/api/latest` is answered by the Worker (`_worker.js`). It collects tech headlines from News Hub,
  recent high-star repositories from GitHub and two recent research papers picked at random from the Knowledge Graph,
  and keeps the answer for ten minutes. The same answer carries `tips`: twelve knowledge points from the Knowledge
  Base, which the sheep's speech bubble shows in turn. Set `GITHUB_TOKEN` in the Worker's
  settings if GitHub starts refusing anonymous searches.

To see the cards locally, run `npx wrangler dev --port 8788` and open http://127.0.0.1:8788. Opening
`index.html` as a file shows the page without them.

## Deploy

The site is a Cloudflare Worker with static assets, named `socialshields-home`. Cloudflare builds and deploys it
on every push to `main` (Workers Builds), with no build command. `wrangler.jsonc` names `_worker.js` as the Worker
and this folder as its assets; `.assetsignore` lists what is not served.
