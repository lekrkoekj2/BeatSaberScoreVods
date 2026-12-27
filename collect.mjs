// Collects Twitch VODs of plays on my maps, from BeatLeader and MapTts, and stores them under data/.
// No dependencies: runs with `node collect.mjs` (or `deno run -A collect.mjs`).
// Safe to run as often as you like: known plays are updated, never added twice.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import process from "node:process";

const USER_IDS = [4285738, 4336177]; // BeatSaver: Lekrkoekj and Lekr
// BeatLeader credits the map "S10 - Joanne" only to its uploader, so also get the scores on DutchMappingTeam's maps.
const BEATLEADER_MAPPERS = [...USER_IDS, 273785];
const DAY = 24 * 60 * 60 * 1000;
const OVERLAP = 4 * DAY; // look back this far before the last run, as a VOD can be linked some time after the play
const BEATLEADER_START = 90 * DAY; // how far back the first run goes; BeatLeader has no older VODs
const SAME_PLAY = 60 * 1000; // the same play reaches both leaderboards within seconds

const BEATSAVER = "https://api.beatsaver.com";
const BEATLEADER = "https://api.beatleader.com";
const MAPTTS = "https://muffnlabs.de/backend/api/maptts";

const root = new URL("./data/", import.meta.url);
const read = (name, fallback) => {
  const url = new URL(name, root);
  return existsSync(url) ? JSON.parse(readFileSync(url, "utf8")) : fallback;
};
// One entry per line, so git diffs stay small and readable.
const write = (name, value) => {
  const isArray = Array.isArray(value);
  const lines = isArray
    ? value.map((v) => JSON.stringify(v))
    : Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`);
  const [open, close] = isArray ? "[]" : "{}";
  writeFileSync(new URL(name, root), `${open}\n${lines.join(",\n")}\n${close}\n`);
};

async function get(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": "vod-list-collector" }, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      if (attempt === 4) throw new Error(`${url} failed after ${attempt} attempts: ${err.message}`);
      await new Promise((r) => setTimeout(r, 3 ** attempt * 1000));
    }
  }
}

// ---- My maps: everything I uploaded or am a collaborator on ----
const clean = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
async function getMaps() {
  const maps = {};
  for (const id of USER_IDS) {
    for (let before = ""; ;) {
      const { docs } = await get(`${BEATSAVER}/maps/collaborations/${id}?pageSize=100${before && `&before=${before}`}`);
      if (!Array.isArray(docs)) throw new Error("Unexpected response for the map list");
      for (const map of docs) {
        const version = map.versions.find((v) => v.state === "Published") ?? map.versions[0];
        maps[map.id] = {
          song: clean(map.metadata.songName),
          sub: clean(map.metadata.songSubName),
          artist: clean(map.metadata.songAuthorName),
          mapper: clean(map.metadata.levelAuthorName),
          hash: version.hash.toLowerCase(),
          cover: version.coverURL,
          uploaded: map.uploaded,
        };
      }
      const last = docs.at(-1)?.uploaded;
      if (docs.length < 100 || last === before) break;
      before = last;
    }
  }
  return maps;
}

// ---- Sources: both return plays in the same shape ----
async function fromBeatLeader(maps, since, now) {
  const plays = [];
  for (let page = 1, seen = 0; ; page++) {
    const { data, metadata } = await get(`${BEATLEADER}/scores/all?mappers=${BEATLEADER_MAPPERS}&sortBy=date&order=desc&count=100&page=${page}` +
      `&date_from=${Math.floor(since / 1000)}&date_to=${Math.floor(now / 1000)}`);
    if (!Array.isArray(data)) throw new Error("Unexpected response for the scores");
    for (const score of data) {
      const { song, difficulty } = score.leaderboard;
      const map = song.id.replace(/x+$/, ""); // BeatLeader adds an x for each older version
      if (!score.twitchVod || !maps[map]) continue;
      plays.push({
        time: score.timepost * 1000,
        player: score.player.name, playerId: score.playerId,
        map, diff: difficulty.difficultyName, mode: difficulty.modeName,
        acc: +score.accuracy.toFixed(4), mods: score.modifiers || undefined,
        video: String(score.twitchVod.videoId), at: score.twitchVod.offset,
        bl: score.leaderboardId,
      });
    }
    seen += data.length;
    if (!data.length || seen >= metadata.total) return plays;
  }
}

async function fromMapTts(maps, since) {
  // MapTts can only search on text, so search on the mapper names and check the maps afterwards.
  const authors = Object.values(maps).map((m) => m.mapper);
  const terms = ["lekr", ...new Set(authors.filter((name) => !name.toLowerCase().includes("lekr")))];
  const found = new Map();
  for (const term of terms) {
    for (let page = 1; ; page++) {
      const scores = await get(`${MAPTTS}/scores/${page}/${encodeURIComponent(term)}`);
      if (!Array.isArray(scores)) throw new Error("Unexpected response for the scores");
      for (const score of scores) found.set(`${score.scoreId} ${score.timeSet}`, score); // an improved score keeps its id
      const times = scores.map((s) => Date.parse(s.timeSet)).filter(Number.isFinite);
      if (!scores.length || Math.min(...times) < since) break;
    }
  }

  // Scores on an older version of a map have another hash.
  const ids = new Map(Object.entries(maps).map(([id, map]) => [map.hash, id]));
  const unknown = [...new Set([...found.values()].map((s) => s.songHash.toLowerCase()))].filter((hash) => !ids.has(hash));
  for (let i = 0; i < unknown.length; i += 50) {
    const hashes = unknown.slice(i, i + 50);
    if (hashes.length === 1) hashes.push(Object.values(maps)[0].hash); // a single hash gets another kind of response
    for (const [hash, map] of Object.entries(await get(`${BEATSAVER}/maps/hash/${hashes}`))) if (map) ids.set(hash.toLowerCase(), map.id);
  }

  const plays = [];
  for (const score of found.values()) {
    const map = ids.get(score.songHash.toLowerCase());
    const [, video, h = 0, m = 0, s = 0] = score.twitchUrl?.match(/\/videos\/(\d+)(?:\?t=(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?)?/) ?? [];
    const [, diff, mode] = score.difficultyRaw.match(/^_(.+)_Solo(.+)$/) ?? [];
    const time = Date.parse(score.timeSet);
    if (!maps[map] || !video || !diff || !Number.isFinite(time)) continue;
    plays.push({
      time, player: score.playerName, playerId: score.scoresaberId,
      map, diff, mode, acc: score.maxScore > 0 ? +(score.score / score.maxScore).toFixed(4) : undefined,
      video, at: h * 3600 + m * 60 + +s,
      ss: score.leaderboardId,
    });
  }
  return plays;
}

// ---- One list, in which a play submitted to both leaderboards is one entry ----
const isSame = (a, b) => a.map === b.map && a.diff === b.diff && a.mode === b.mode && Math.abs(a.time - b.time) <= SAME_PLAY &&
  (a.playerId === b.playerId || a.video === b.video);
function merge(plays, incoming) {
  let added = 0;
  for (const play of incoming) {
    const i = plays.findIndex((p) => isSame(p, play));
    if (i < 0) { plays.push(play); added++; }
    // BeatLeader's details win, whichever came first
    else plays[i] = play.bl || !plays[i].bl ? { ...plays[i], ...play } : { ...play, ...plays[i] };
  }
  return added;
}

mkdirSync(root, { recursive: true });
const now = Date.now();
const known = read("maps.json", {});
const maps = await getMaps();
// Refuse to store nonsense: a failed run is visible, silently wrong data is not.
if (Object.keys(maps).length < Math.max(1, Object.keys(known).length * 0.8)) {
  throw new Error(`Got only ${Object.keys(maps).length} maps while ${Object.keys(known).length} are known, not saving this`);
}
const allMaps = { ...known, ...maps }; // keeps maps that were removed from BeatSaver

const plays = read("plays.json", []);
const checked = read("checked.json", {}); // when each source last worked, so nothing is missed after an outage
const sources = {
  beatleader: () => fromBeatLeader(allMaps, checked.beatleader ? checked.beatleader - OVERLAP : now - BEATLEADER_START, now),
  maptts: () => fromMapTts(allMaps, checked.maptts ? checked.maptts - OVERLAP : 0),
};
const names = Object.keys(sources);
const results = await Promise.allSettled(names.map((name) => sources[name]()));
results.forEach((result, i) => {
  if (result.status === "rejected") return console.log(`::warning::${names[i]} couldn't be updated: ${result.reason.message}`);
  const added = merge(plays, result.value);
  checked[names[i]] = now;
  console.log(`${names[i]}: ${result.value.length} plays with a VOD, ${added} new`);
});

write("maps.json", allMaps);
write("plays.json", plays.sort((a, b) => b.time - a.time));
write("checked.json", checked);
console.log(`${plays.length} plays in total, on ${Object.keys(maps).length} maps`);
if (results.every((r) => r.status === "rejected")) process.exitCode = 1;
