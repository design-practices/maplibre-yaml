/**
 * The on-page notice reads well to a site's visitors (0.8.1 review F1):
 * a plain lead line ("Part of this map couldn't load"), with the author's
 * fix (paths, folders, did-you-mean) in a "Details for the map's author"
 * disclosure -- open while the page is served from this computer
 * (localhost, file://), closed on a published site. Every detail stays in
 * the page; the notice stays dismissible and role="status".
 */
import { describe, it, expect } from "vitest";
import { MapNotice, isLocalPage } from "../../src/components/map-notice";

const host = () => {
  const el = document.createElement("div");
  document.body.appendChild(el);
  return el;
};

describe("map notice for visitors and authors", () => {
  it("leads with a plain line and keeps the author's fix in a details disclosure", () => {
    const h = host();
    const notice = new MapNotice(h, { openDetails: false });
    notice.add("Data file `/data/x.geojson` didn't load (404 Not Found), so layer `x` has no data.");
    const root = h.querySelector(".ml-map-notice")!;
    expect(root.getAttribute("role")).toBe("status");
    expect(root.querySelector("strong")!.textContent).toBe("Part of this map couldn't load");
    const details = root.querySelector("details")!;
    expect(details.open).toBe(false);
    expect(details.querySelector("summary")!.textContent).toBe("Details for the map's author");
    expect(details.textContent).toContain("Data file /data/x.geojson didn't load");
    expect(root.querySelector("button[aria-label='Dismiss this notice']")).not.toBeNull();
  });

  it("opens the details while the page is served from this computer", () => {
    const h = host();
    new MapNotice(h, { openDetails: true }).add("Layer `a` isn't drawn.");
    expect(h.querySelector<HTMLDetailsElement>(".ml-map-notice details")!.open).toBe(true);
  });

  it("names its parts and its kind, and carries no inline style but its placement (ml-djax.12)", () => {
    const h = host();
    const notice = new MapNotice(h, { openDetails: true });
    notice.add("Layer `a` isn't drawn: did you mean `b`?", "hint");
    const root = h.querySelector<HTMLElement>(".ml-map-notice")!;
    expect(root.dataset["part"]).toBe("root");
    expect(root.dataset["kind"]).toBe("hint");
    const part = (name: string) => root.querySelector(`[data-part="${name}"]`);
    expect(part("title")).toBe(root.querySelector("strong"));
    expect(part("details")).toBe(root.querySelector("details"));
    expect(part("summary")).toBe(root.querySelector("summary"));
    expect(part("list")).toBe(root.querySelector("ul"));
    expect(part("dismiss")).toBe(root.querySelector("button"));
    for (const name of ["title", "details", "summary", "list", "dismiss"]) {
      expect(part(name)!.classList.contains(`ml-map-notice-${name}`)).toBe(true);
    }
    // A failure turns the kind, as it turns the lead line.
    notice.add("Data file `x.geojson` didn't load.");
    expect(root.dataset["kind"]).toBe("failure");
    for (let i = 0; i < 6; i++) notice.add(`Line ${i}`);
    expect(root.querySelectorAll('[data-part="item"]')).toHaveLength(6);
    // "and N more" had no inline style, and gets no rule: a part of its own, not an item.
    expect(root.querySelectorAll('[data-part="more"]')).toHaveLength(1);
    expect(root.querySelector("ul")!.lastElementChild!.getAttribute("data-part")).toBe("more");
    // The geometry is the sheet's; the code spans and links inside a line are the entry's (appendMessage).
    expect([...root.querySelectorAll("[style]")].every((el) => el.tagName === "CODE" || el.tagName === "A")).toBe(true);
    expect(root.getAttribute("style")).toBeNull();
  });

  it("adds its rules to the chrome sheet: the root keyed on its part, so the bare notice is not reached", () => {
    new MapNotice(host()).add("Layer `a` isn't drawn.");
    const css = [...document.head.querySelectorAll("style")].map((s) => s.textContent).join("");
    expect(css).toMatch(/@layer nolli\.base\{\.ml-map-notice:where\(\[data-part=root\]\)\{position:absolute;top:var\(--ml-map-notice-top,/);
    expect(css).toContain("padding:8px 32px 8px 12px;background:#fffbeb;color:#78350f;border:1px solid #f59e0b;border-radius:4px;");
    expect(css).toContain(".ml-map-notice-list>:where([data-part=item]){margin:2px 0}");
    expect(css).toContain(".ml-map-notice-dismiss{position:revert-layer;top:revert-layer;");
    // A finger's 44 px target is a media rule now, not a value picked at mount.
    expect(css).toContain(
      "@media (pointer:coarse){@layer nolli.base{.ml-map-notice:where([data-part=root]){padding-right:44px}.ml-map-notice-dismiss{top:0;right:0;width:44px;height:44px}}"
    );
    expect(css).toContain(":where(.nolli,[data-nolli]) .ml-map-notice:where([data-part=root]){font:12px/var(--nolli-type-leading-s,18px)");
    // Nothing keys on the bare class alone, which the entry's bare notice also wears.
    expect(css).not.toMatch(/\.ml-map-notice[{ ,]/);
    // Every selector is one class in specificity: qualifiers sit in :where(). Listed
    // by shape, so a bare [attr], type or pseudo-class qualifier fails too.
    const selectors = [...css.matchAll(/(?:^|[{}])([^{}@]*\.ml-map-notice[^{}]*)\{/g)].map((m) => m[1]!.trim());
    expect(selectors.length).toBeGreaterThan(10);
    for (const selector of selectors) {
      expect(selector).toMatch(/^(:where\(\.nolli,\[data-nolli\]\) )?\.ml-map-notice(-[a-z]+)?(>)?(:where\([^)]*\))?$/);
    }
  });

  it("knows a local page from a published one", () => {
    const at = (href: string) => ({ location: new URL(href) }) as unknown as Document;
    expect(isLocalPage(at("http://localhost:4321/"))).toBe(true);
    expect(isLocalPage(at("http://127.0.0.1:3000/my-repo/"))).toBe(true);
    expect(isLocalPage(at("http://[::1]:8080/"))).toBe(true);
    expect(isLocalPage(at("file:///home/s/site/index.html"))).toBe(true);
    // Dev servers bound to every interface (`--host`) print these addresses.
    expect(isLocalPage(at("http://0.0.0.0:4321/"))).toBe(true);
    expect(isLocalPage(at("http://[::]:4321/"))).toBe(true);
    expect(isLocalPage(at("http://0.0.0.0.example.com/"))).toBe(false);
    expect(isLocalPage(at("https://someone.github.io/my-repo/"))).toBe(false);
    expect(isLocalPage(at("https://example.com/"))).toBe(false);
  });
});
