import { h } from "./dom.js";
import { icon } from "./icons.js";

const PAGE = 50;
const EXPIRED = 60 * 24 * 60 * 60 * 1000; // Twitch keeps VODs for 60 days at most
const DIFFS = { ExpertPlus: "Expert+" };

const $ = (id) => document.getElementById(id);
const [search, count, list, more, updated] = ["search", "count", "list", "more", "updated"].map($);

const dateTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });
const date = new Intl.DateTimeFormat("en-GB", { dateStyle: "long" });
const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
const UNITS = [["year", 365 * 86400], ["month", 30 * 86400], ["day", 86400], ["hour", 3600], ["minute", 60]];
function ago(time) {
  const seconds = (Date.now() - time) / 1000;
  const [unit, size] = UNITS.find(([, size]) => seconds >= size) ?? ["minute", 60];
  return relative.format(-Math.floor(Math.max(0, seconds) / size), unit);
}
const simplify = (text) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const link = (href, props, ...children) => h("a", { href, target: "_blank", rel: "noopener", ...props }, ...children);

// Difficulty types with an icon on BeatSaver
const MODES = {
  Standard: "Standard", OneSaber: "One Saber", NoArrows: "No Arrows", "90Degree": "90 Degree", "360Degree": "360 Degree",
  Lightshow: "Lightshow", Lawless: "Lawless", Legacy: "Legacy",
};
const image = (name, alt = "") => h("img", { class: "pill-icon", src: `icons/${name}.svg`, alt });

function row({ play, map }) {
  const old = Date.now() - play.time > EXPIRED;
  const player = play.bl ? `https://beatleader.com/u/${play.playerId}` : `https://scoresaber.com/u/${play.playerId}`;
  const diff = DIFFS[play.diff] ?? play.diff;
  const mode = MODES[play.mode];
  const card = h("li", { class: "card" },
    link(`https://beatsaver.com/maps/${play.map}`, { class: "cover-link", tabindex: "-1", "aria-hidden": "true" }, h("img", { class: "cover", src: map.cover, alt: "", loading: "lazy" })),
    h("div", { class: "info" },
      h("p", { class: "who" }, link(player, { class: "player" }, play.player), " played"),
      h("p", { class: "what" }, link(`https://beatsaver.com/maps/${play.map}`, { class: "song" }, map.song, map.sub && h("em", {}, ` ${map.sub}`)),
        h("span", { class: "artist" }, map.artist)),
      h("p", { class: "dim" }, `Mapped by ${map.mapper}`, map.uploaded && h("span", { class: "uploaded" }, `Uploaded ${date.format(new Date(map.uploaded))}`)),
      h("div", { class: "pills" },
        h("span", { class: `pill d-${play.diff}`, title: `${diff} ${mode ?? play.mode}` }, mode && image(play.mode.toLowerCase(), mode), mode ? diff : `${diff} ${play.mode}`),
        play.bl && link(`https://beatleader.com/leaderboard/global/${play.bl}`, { class: "pill beatleader" }, image("beatleader"), "BeatLeader"),
        play.ss && link(`https://scoresaber.com/leaderboard/${play.ss}`, { class: "pill scoresaber" }, image("scoresaber"), "ScoreSaber"))),
    h("div", { class: "side" },
      h("time", { datetime: new Date(play.time).toISOString(), title: dateTime.format(play.time) }, icon("clock"), ago(play.time)),
      h("span", { class: "dim" }, [play.acc && `${(play.acc * 100).toFixed(2)}%`, play.mods].filter(Boolean).join(" · ")),
      link(`https://www.twitch.tv/videos/${play.video}?t=${play.at}s`, {
        class: `button twitch${old ? " old" : ""}`, title: old ? "Twitch has probably deleted this VOD by now" : null,
        "aria-label": `Watch ${play.player} play ${map.song}`,
      }, icon("twitch"), "VOD")));
  card.style.setProperty("--cover", `url("${map.cover}")`);
  return card;
}

let entries = [], shown = [], visible = 0;
function showMore() {
  list.append(...shown.slice(visible, visible + PAGE).map(row));
  visible = Math.min(visible + PAGE, shown.length);
  more.hidden = visible >= shown.length;
}
function update() {
  const words = simplify(search.value).split(/\s+/).filter(Boolean);
  shown = entries.filter((e) => words.every((word) => e.text.includes(word)));
  count.textContent = `${shown.length.toLocaleString("en")} ${shown.length === 1 ? "play" : "plays"}`;
  visible = 0;
  list.replaceChildren();
  if (shown.length) showMore();
  else { list.append(h("li", { class: "card empty" }, "No plays found.")); more.hidden = true; }
}

// The blurred covers of the newest plays, behind the top of the screen
function glow(covers) {
  let at = 0;
  const show = () => {
    const old = [...$("glow").children];
    const image = new Image();
    image.onload = () => {
      const layer = h("div", { class: "glow-layer" });
      layer.style.backgroundImage = `url("${image.src}")`;
      $("glow").append(layer);
      layer.getBoundingClientRect(); // so the fade starts from invisible
      layer.classList.add("on");
      for (const l of old) { l.classList.remove("on"); setTimeout(() => l.remove(), 4200); }
    };
    image.src = covers[at++ % covers.length];
  };
  show();
  if (covers.length > 1 && !matchMedia("(prefers-reduced-motion: reduce)").matches) setInterval(() => { if (!document.hidden) show(); }, 15000);
}

search.before(icon("search"));
search.value = new URLSearchParams(location.search).get("search") ?? "";
search.addEventListener("input", () => {
  history.replaceState(null, "", search.value ? `?search=${encodeURIComponent(search.value)}` : "./");
  update();
});
more.addEventListener("click", showMore);

try {
  const load = async (name) => {
    const res = await fetch(`data/${name}.json`, { cache: "no-cache" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  };
  const [plays, maps, checked] = await Promise.all(["plays", "maps", "checked"].map(load));
  entries = plays.map((play) => {
    const map = maps[play.map];
    return { play, map, text: simplify([play.player, map.song, map.sub, map.artist, map.mapper].join(" ")) };
  });
  update();
  const covers = [...new Set(entries.map((e) => e.map.cover))].slice(0, 6);
  if (covers.length) glow(covers);
  const last = Math.max(...Object.values(checked));
  if (Number.isFinite(last)) updated.append("Updated ", h("time", { title: dateTime.format(last) }, ago(last)));
} catch (err) {
  console.error(err);
  list.replaceChildren(h("li", { class: "card error" }, "The plays couldn't be loaded. Try reloading the page."));
}
