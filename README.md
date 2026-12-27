# Beat Saber VODs

A list of Twitch VODs of people playing my Beat Saber maps, on a GitHub Pages site. No build step, no dependencies.

[collect.yml](.github/workflows/collect.yml) runs [collect.mjs](collect.mjs) every 3 hours, then publishes the site. The maps are
everything uploaded by or made in collaboration with the BeatSaver accounts in `USER_IDS`. The VODs come from
[BeatLeader](https://beatleader.com) and [MapTts](https://muffnlabs.de/maptts) (ScoreSaber). A play submitted to both
leaderboards becomes one entry.

| File in `data/` | Contents |
| --- | --- |
| `plays.json` | Every play with a VOD, newest first. `bl` and `ss` are the leaderboards it's on, `at` is the second it starts in the VOD. |
| `maps.json` | The maps. |
| `checked.json` | When each source was last collected. |

The icons in `icons/` come from [BeatSaver](https://github.com/beatmaps-io/beatsaver-main).

## Setting up

In the repository settings, set Pages → Source to "GitHub Actions". Then run Actions → Collect and publish.

## Trying changes locally

    deno run -A collect.mjs
    deno run -A jsr:@std/http/file-server --port 8124
