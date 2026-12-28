// The JavaScript half: listen for the events the document's click.emit
// sends. They arrive only because the page set `trust` on <ml-map>; the
// button removes it (or puts it back), and the next click logs nothing (or
// logs again). Each line is one event's detail: { event, payload }.
const mapEl = document.querySelector("ml-map");
const log = document.querySelector("[data-emit-log]");
const toggle = document.querySelector("[data-trust-toggle]");
let count = 0;

mapEl.addEventListener("ml-map:emit", (e) => {
  if (count === 0) log.textContent = "";
  count += 1;
  const line = document.createElement("div");
  line.textContent = `${count}. ${e.detail.event} ${JSON.stringify(e.detail.payload)}`;
  log.append(line);
});

toggle.addEventListener("click", () => {
  const trusted = mapEl.hasAttribute("trust");
  mapEl.toggleAttribute("trust", !trusted);
  toggle.textContent = trusted ? "Restore trust" : "Remove trust";
});
