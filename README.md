# ping-pong

Live: https://jangrau13.github.io/solid-ping-pong/

Short videos that live in your own [Solid](https://solidproject.org/) pod. The page has no backend: it reads and writes pods directly from the browser.

Sister app: [bird](https://jangrau13.github.io/solid-bird/) (microblog). Both apps use the same ActivityStreams 2 vocabulary, so posts from bird show up here as animated slides and ping-pong videos play inside bird.

## How it works

- Log in with your Solid pod provider (default: `https://wiser-solid-xi.interactions.ics.unisg.ch/`).
- Uploads go to `solid-ping-pong/public/media/` (everyone) or `solid-ping-pong/media/` (friends), described as `as:Video` in `videos.ttl` next to them.
- Follow sends an `as:Follow` to the other person's `ldp:inbox` and adds `foaf:knows` to your profile. Accepting a request adds the sender to `social/followers.ttl` and to the access control of your videos.
- The feed is a single [Comunica](https://comunica.dev/) link-traversal query starting at your WebID. It follows `foaf:knows` 2 hops and finds videos through each person's public type index. "For You" includes public videos from friends of friends.
- The profile page lists every write the app made, with links to the raw Turtle documents.

## Run locally

```bash
npm install
npm run dev
npm test
```

Pushing to `main` deploys to GitHub Pages via `.github/workflows/pages.yml`.
