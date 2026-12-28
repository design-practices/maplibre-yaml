/**
 * The release acceptance checklist (examples/verification/release-0.12/)
 * — browser verification of the page a maintainer works through before
 * cutting 0.12.
 *
 *  - the page renders one row per checklist.json row, under its theme, and
 *    the effects contract's matrix with one cell per contract-matrix.json cell;
 *  - a pass / fail mark and a note survive a reload (the page keeps them in
 *    localStorage), and "Clear marks" is the only thing that removes them;
 *  - every demo page it links is served.
 *
 * Whether each row names pages, specs and test titles that exist, and
 * whether every pending changeset has a row, is docs/test/release-checklist.test.mjs.
 */
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const PAGE = "/examples/verification/release-0.12/index.html";
const checklist = JSON.parse(readFileSync("examples/verification/release-0.12/checklist.json", "utf8"));
const matrix = JSON.parse(readFileSync("packages/effects/src/contract-matrix.json", "utf8"));

test("renders every row and the effects matrix", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(PAGE);
  await expect(page.locator("body[data-ready='1']")).toBeAttached();
  await expect(page.locator("[data-row]")).toHaveCount(checklist.rows.length);
  for (const r of checklist.rows) {
    await expect(page.locator(`[data-theme-id='${r.theme}'] [data-row='${r.id}']`)).toHaveCount(1);
  }
  await expect(page.locator("[data-matrix] [data-cell]")).toHaveCount(matrix.cells.length);
  await expect(page.locator("#summary")).toContainText(`to check of ${checklist.rows.length}`);
  expect(errors).toEqual([]);
});

test("a mark and a note survive a reload", async ({ page }) => {
  await page.goto(PAGE);
  await expect(page.locator("body[data-ready='1']")).toBeAttached();
  const first = checklist.rows[0].id;
  const row = page.locator(`[data-row='${first}']`);
  await row.getByRole("button", { name: "Pass" }).click();
  await row.getByRole("textbox").fill("looked right");
  await row.getByRole("textbox").press("Tab");
  await page.reload();
  await expect(page.locator("body[data-ready='1']")).toBeAttached();
  await expect(row).toHaveAttribute("data-mark", "pass");
  await expect(row.getByRole("textbox")).toHaveValue("looked right");
  await expect(page.locator("#summary .pass")).toHaveText("1");

  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Clear marks" }).click();
  await expect(page.locator("body[data-ready='1']")).toBeAttached();
  await expect(row).not.toHaveAttribute("data-mark", "pass");
  await expect(page.locator("#summary .pass")).toHaveText("0");
});

test("every demo it links is served", async ({ request }) => {
  const pages = new Set<string>();
  for (const r of checklist.rows) for (const p of [r.demo, ...(r.demoAlt ?? [])]) if (p) pages.add(p);
  for (const c of matrix.cells) if (c.demo) pages.add(`${c.demo.page}?${c.demo.query}`);
  for (const p of pages) {
    const res = await request.get(p);
    expect(res.status(), p).toBe(200);
  }
});
