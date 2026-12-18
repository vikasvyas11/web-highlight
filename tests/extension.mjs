import assert from "node:assert/strict";
import path from "node:path";
import { existsSync } from "node:fs";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import { chromium, expect } from "@playwright/test";

const profile = await mkdtemp(path.join(os.tmpdir(), "underlight-test-"));
const extension = path.resolve("extension");
const address = "http://underlight.test/article";
const secondAddress = "http://underlight.test/second-paper";
const colors = ["yellow", "orange", "pink", "red", "green", "blue", "black"];
const kinds = ["highlight", "underline", "note"];
let context;

async function launch() {
  const systemChrome = process.platform === "win32" && path.join(process.env.ProgramFiles || "C:/Program Files", "Google/Chrome/Application/chrome.exe");
  const executablePath = process.argv[2] || process.env.UNDERLIGHT_BROWSER || (systemChrome && existsSync(systemChrome) ? systemChrome : undefined);
  const brandedChrome = /google[\\/].*chrome\.exe$/i.test(executablePath || "");
  context = await chromium.launchPersistentContext(profile, {
    channel: "chromium", executablePath, headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--enable-unsafe-extension-debugging", ...(brandedChrome ? [] : ["--disable-extensions-except=" + extension, "--load-extension=" + extension])]
  });
  const page = context.pages()[0];
  const session = await context.newCDPSession(page);
  if (brandedChrome) {
    await page.goto("chrome://extensions/");
    const toggle = page.locator("#devMode");
    if (await toggle.getAttribute("aria-pressed") !== "true" && !await toggle.evaluate(n => n.checked)) await toggle.click();
  }
  // Branded Chrome disables --load-extension. Its testing protocol can load a local build.
  if (!context.serviceWorkers().length) {
    try {
      const browserSession = await context.browser().newBrowserCDPSession();
      const { id } = await browserSession.send("Extensions.loadUnpacked", { path: extension });
      await browserSession.detach();
      if (id) return { page, session, id };
    }
    catch (error) {
      if (!/already|duplicate/i.test(error.message) && !context.serviceWorkers().length)
        console.log("Checking extension startup:", error.message);
    }
  }
  const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker", { timeout: 12000 });
  const id = new URL(worker.url()).host;
  return { page, session, id };
}

async function fixture(page) {
  const rows = kinds.flatMap(kind => colors.map(color => '<p id="' + kind + '-' + color + '">' +
    kind + ' a <em>' + color + '</em> passage.</p>')).join("");
  await page.route("http://underlight.test/**", route => {
    if (route.request().url() === secondAddress) {
      return route.fulfill({
        contentType: "text/html",
        body: "<!doctype html><title>Second paper</title><style>body{padding:35px;font:18px/1.5 Arial}p{width:max-content}</style><h1>Second paper</h1><p id=\"second-quote\">Graph attention layers aggregate neighbor features.</p>"
      });
    }
    return route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>Practice page</title><style>body{padding:35px;font:18px/1.5 Arial}p{width:max-content}</style><h1>Practice page</h1>" + rows
    });
  });
  await page.goto(address);
}

async function select(page, id) {
  const target = page.locator("#" + id);
  await target.scrollIntoViewIfNeeded();
  await target.evaluate(node => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  });
  await page.keyboard.press("Shift");
  await expect(page.locator("underlight-panel")).toBeAttached();
}

// Read control geometry via the debugging protocol. The production shadow root stays closed to the site.
async function shadowBox(session, hostSelector, fn, ...args) {
  const { root } = await session.send("DOM.getDocument");
  const { nodeId } = await session.send("DOM.querySelector", { nodeId: root.nodeId, selector: hostSelector });
  assert.ok(nodeId, "Missing host " + hostSelector);
  const { node } = await session.send("DOM.describeNode", { nodeId, depth: 1, pierce: true });
  const { object } = await session.send("DOM.resolveNode", { backendNodeId: node.shadowRoots[0].backendNodeId });
  const { result } = await session.send("Runtime.callFunctionOn", {
    objectId: object.objectId,
    arguments: args.map(value => ({ value })),
    returnByValue: true,
    functionDeclaration: fn
  });
  return result.value;
}

async function control(page, session, name) {
  const coords = await shadowBox(session, "underlight-panel", `function(name) {
    const b = [...this.querySelectorAll("button,textarea,input,select")].find(b => (b.getAttribute("aria-label") || b.textContent) === name);
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return [r.x + r.width/2, r.y + r.height/2];
  }`, name);
  assert.ok(coords, "Missing control " + name);
  await page.mouse.click(...coords);
}

async function downloadExport(library) {
  const [download] = await Promise.all([
    library.waitForEvent("download"),
    library.getByRole("button", { name: "Export JSON" }).click()
  ]);
  assert.match(download.suggestedFilename(), /^underlight-research-\d{4}-\d{2}-\d{2}\.json$/);
  return JSON.parse(await readFile(await download.path(), "utf8"));
}

async function downloadMarkdown(library) {
  const [download] = await Promise.all([
    library.waitForEvent("download"),
    library.getByRole("button", { name: "Export Markdown" }).click()
  ]);
  assert.match(download.suggestedFilename(), /^underlight-notes-\d{4}-\d{2}-\d{2}\.md$/);
  return readFile(await download.path(), "utf8");
}

try {
  let { page, session, id } = await launch();
  await fixture(page);
  const lib = await context.newPage();
  await lib.goto("chrome-extension://" + id + "/library.html");
  await expect(lib.getByText("Save your first passage")).toBeVisible();
  await expect(lib.getByRole("button", { name: "Export JSON" })).toBeDisabled();
  await expect(lib.getByRole("button", { name: "Export Markdown" })).toBeDisabled();
  await expect(lib.getByRole("button", { name: "Copy Markdown" })).toBeDisabled();

  // Seed a legacy v1.1 record without a `project` field to verify backward-compatible retention.
  const legacyKey = "annotation:" + encodeURIComponent(secondAddress) + ":legacy-v11";
  await lib.evaluate(async k => {
    await chrome.storage.local.set({
      [k]: {
        id: "legacy-v11",
        url: "http://underlight.test/second-paper",
        title: "Second paper",
        kind: "note",
        color: "yellow",
        note: "Legacy v1.1 note preserved",
        created: 1700000000000,
        anchor: { start: 0, exact: "Graph attention layers", before: "", after: " aggregate neighbor features." }
      }
    });
  }, legacyKey);
  await expect(lib.locator("article")).toHaveCount(1);
  await expect(lib.locator("article .card-project")).toHaveValue("Default");

  for (const kind of kinds) {
    for (const color of colors) {
      if (kind === "highlight" && color === "yellow") {
        const box = await page.locator("#highlight-yellow").boundingBox();
        await page.mouse.move(box.x, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width, box.y + box.height / 2, { steps: 10 });
        await page.mouse.up();
        await expect(page.locator("underlight-panel")).toBeAttached();
      } else {
        await select(page, kind + "-" + color);
      }
      await control(page, session, color);
      await control(page, session, kind[0].toUpperCase() + kind.slice(1));
      if (kind === "note") {
        await page.keyboard.insertText("Remember " + color);
        await control(page, session, "Save");
      }
      await expect(page.locator("underlight-panel")).toHaveCount(0);
    }
  }
  await expect(lib.locator("article")).toHaveCount(22);
  await lib.getByText("Saved in this browser profile").click();
  await expect(lib.locator("#storage-folder")).toHaveText("Local Extension Settings/" + id);
  await access(path.join(profile, "Default", "Local Extension Settings", id));
  await lib.getByText("Saved in this browser profile").click();
  const fullExport = await downloadExport(lib);
  assert.equal(fullExport.format, "underlight-research");
  assert.equal(fullExport.schemaVersion, 1);
  assert.equal(fullExport.pages.length, 2);
  const practicePage = fullExport.pages.find(p => p.url === address);
  assert.ok(practicePage && practicePage.title === "Practice page");
  assert.deepEqual(new Set(practicePage.annotations.map(a => a.type + "-" + a.color)),
    new Set(kinds.flatMap(type => colors.map(color => type + "-" + color))));
  for (const a of practicePage.annotations) {
    assert.ok(a.id && a.quote && a.project === "Default" && Date.parse(a.createdAt));
    if (a.type !== "note") assert.equal(a.note, null);
  }
  await lib.getByRole("button", { name: "Notes", exact: true }).click();
  await lib.getByLabel("Filter by color").selectOption("black");
  await expect(lib.locator("article")).toHaveCount(1);
  await lib.getByRole("button", { name: "Edit note" }).click();
  await lib.getByLabel("Note text").fill("Edited locally");
  await lib.getByRole("button", { name: "Save", exact: true }).click();
  await lib.getByLabel("Search annotations").fill("edited locally");
  await expect(lib.locator("article")).toHaveCount(1);
  const filteredExport = await downloadExport(lib);
  assert.equal(filteredExport.pages[0].annotations.length, 1);
  assert.equal(filteredExport.pages[0].annotations[0].note, "Edited locally");
  assert.equal(filteredExport.pages[0].annotations[0].quote, "note a black passage.");
  await lib.getByLabel("Search annotations").fill("unrelated");
  await expect(lib.getByText("No matching annotations")).toBeVisible();
  await expect(lib.getByRole("button", { name: "Export JSON" })).toBeDisabled();
  await expect(lib.getByRole("button", { name: "Export Markdown" })).toBeDisabled();
  await expect(lib.getByRole("button", { name: "Copy Markdown" })).toBeDisabled();

  // Reset filters and create a custom project via the on-page selection toolbar.
  await lib.getByLabel("Search annotations").fill("");
  await lib.getByLabel("Filter by color").selectOption("");
  await lib.getByRole("button", { name: "All annotations", exact: true }).click();
  await expect(lib.locator("article")).toHaveCount(22);

  await page.goto(secondAddress);
  await expect.poll(() => page.evaluate(() => CSS.highlights.size)).toBe(1);
  await select(page, "second-quote");
  await control(page, session, "New project");
  await control(page, session, "New project name");
  await page.keyboard.insertText("GNN Study");
  await control(page, session, "Add");
  await control(page, session, "blue");
  await control(page, session, "Note");
  await page.keyboard.insertText("Compare attention heads");
  await control(page, session, "Save");
  await expect(page.locator("underlight-panel")).toHaveCount(0);
  await expect(lib.locator("article")).toHaveCount(23);

  // Test library organization: By webpage vs By project, project filter, card reassignment, and project removal.
  await lib.getByRole("button", { name: "By project" }).click();
  await expect(lib.locator(".project-group h2")).toContainText(["GNN Study", "Default"]);
  const mdByProject = await downloadMarkdown(lib);
  assert.match(mdByProject, /^# Underlight Notes/m);
  assert.match(mdByProject, /^## GNN Study/m);
  assert.match(mdByProject, /^### \[Second paper\]\(http:\/\/underlight\.test\/second-paper\)/m);
  assert.match(mdByProject, /^> Graph attention layers aggregate neighbor features\./m);
  assert.match(mdByProject, /Compare attention heads/);
  assert.ok(!/<[a-z][\s\S]*>/i.test(mdByProject), "Markdown export should not contain raw HTML tags");

  await lib.getByLabel("Filter by project").selectOption("GNN Study");
  await expect(lib.locator("article")).toHaveCount(1);
  const mdFiltered = await downloadMarkdown(lib);
  assert.match(mdFiltered, /^# Underlight Notes — GNN Study/m);

  // Test Copy Markdown into clipboard (with fallback spy if headless blocks clipboard permissions).
  let copiedText = "";
  await lib.evaluate(() => {
    window.__copied = "";
    const orig = navigator.clipboard?.writeText?.bind(navigator.clipboard);
    navigator.clipboard.writeText = async text => {
      window.__copied = text;
      if (orig) { try { await orig(text); } catch {} }
    };
  });
  await lib.getByRole("button", { name: "Copy Markdown" }).click();
  await expect(lib.locator("#copy-md")).toHaveText("Copied!");
  await expect(lib.locator("#status")).toContainText("Copied Markdown for 1 annotation.");
  copiedText = await lib.evaluate(() => window.__copied);
  assert.match(copiedText, /^# Underlight Notes — GNN Study/m);
  assert.match(copiedText, /Compare attention heads/);

  // Reassign the legacy v1.1 record to a temporary project and then remove that project safely.
  await lib.getByLabel("Filter by project").selectOption("");
  await lib.getByRole("button", { name: "By webpage" }).click();
  const mdByPage = await downloadMarkdown(lib);
  assert.match(mdByPage, /^## \[Second paper\]\(http:\/\/underlight\.test\/second-paper\)/m);
  assert.match(mdByPage, /Project: GNN Study/);

  await lib.getByRole("button", { name: "Projects", exact: true }).click();
  await lib.getByLabel("New project").fill("Temp Sprint");
  await lib.getByRole("button", { name: "Add project" }).click();
  await expect(lib.locator("#project-list")).toContainText("Temp Sprint");
  await lib.getByRole("button", { name: "Done" }).click();

  const legacyCard = lib.locator("article").filter({ hasText: "Legacy v1.1 note preserved" });
  await legacyCard.locator(".card-project").selectOption("Temp Sprint");
  await lib.getByLabel("Filter by project").selectOption("Temp Sprint");
  await expect(lib.locator("article")).toHaveCount(1);
  await expect(legacyCard).toContainText("Legacy v1.1 note preserved");

  await lib.getByRole("button", { name: "Projects", exact: true }).click();
  lib.once("dialog", dialog => dialog.accept());
  await lib.locator("#project-list li").filter({ hasText: "Temp Sprint" }).getByRole("button", { name: "Remove" }).click();
  await expect(lib.locator("#project-list")).not.toContainText("Temp Sprint");
  await lib.getByRole("button", { name: "Done" }).click();
  await expect(lib.locator("article")).toHaveCount(23);
  await expect(legacyCard.locator(".card-project")).toHaveValue("Default");

  await context.close();
  ({ page, session, id } = await launch());
  await fixture(page);
  const second = await context.newPage();
  await second.goto("chrome-extension://" + id + "/library.html");
  await expect(second.locator("article")).toHaveCount(23);
  // Change node identities and shift all offsets, as a rerendered article might.
  await page.evaluate(() => {
    document.body.innerHTML = "<p>New introduction.</p>" + document.body.innerHTML;
  });
  await expect.poll(() => page.evaluate(() => CSS.highlights.size)).toBe(21);

  // Test translucent hover-to-preview on a noted passage, non-trigger on highlight, and Edit from preview.
  await page.bringToFront();
  const noteTarget = page.locator("#note-black em");
  await noteTarget.scrollIntoViewIfNeeded();
  await expect(async () => {
    const noteBox = await noteTarget.boundingBox();
    await page.mouse.move(noteBox.x + noteBox.width / 2, noteBox.y + noteBox.height / 2, { steps: 3 });
    await expect(page.locator("underlight-preview")).toBeAttached({ timeout: 400 });
  }).toPass({ timeout: 4000 });
  const previewInfo = await shadowBox(session, "underlight-preview", `function() {
    const card = this.querySelector(".preview");
    const cs = getComputedStyle(card);
    return {
      text: card.textContent,
      opacity: parseFloat(cs.opacity),
      bg: cs.backgroundColor,
      backdrop: cs.backdropFilter || cs.webkitBackdropFilter || ""
    };
  }`);
  assert.ok(previewInfo.text.includes("Edited locally"), "Preview should show note text");
  assert.ok(previewInfo.text.includes("Default"), "Preview should show project pill");
  assert.ok(previewInfo.opacity < 1 && previewInfo.opacity >= 0.7, "Expected translucent opacity, got " + previewInfo.opacity);
  assert.ok(previewInfo.backdrop.includes("blur"), "Expected backdrop blur, got " + previewInfo.backdrop);

  // Moving onto a plain highlight should dismiss the note preview and not open one for highlights.
  const hlTarget = page.locator("#highlight-yellow");
  await hlTarget.scrollIntoViewIfNeeded();
  const hlBox = await hlTarget.boundingBox();
  await page.mouse.move(hlBox.x + hlBox.width / 2, hlBox.y + hlBox.height / 2);
  await expect(page.locator("underlight-preview")).toHaveCount(0);

  // Hover note again and click Edit inside the preview to open the full editor.
  await noteTarget.scrollIntoViewIfNeeded();
  const noteBox2 = await noteTarget.boundingBox();
  await page.mouse.move(noteBox2.x + noteBox2.width / 2, noteBox2.y + noteBox2.height / 2);
  await expect(page.locator("underlight-preview")).toBeAttached();
  const editCoords = await shadowBox(session, "underlight-preview", `function() {
    const b = this.querySelector(".edit-btn");
    const r = b.getBoundingClientRect();
    return [r.x + r.width/2, r.y + r.height/2];
  }`);
  await page.mouse.click(...editCoords);
  await expect(page.locator("underlight-preview")).toHaveCount(0);
  await expect(page.locator("underlight-panel")).toBeAttached();

  await control(page, session, "Note text");
  await page.keyboard.press("Control+a");
  await page.keyboard.insertText("Reattached on the page");
  await control(page, session, "Save");
  await expect(second.getByText("Reattached on the page")).toBeVisible();
  await page.evaluate(() => history.pushState({}, "", "/other"));
  await expect.poll(() => page.evaluate(() => CSS.highlights.size)).toBe(0);
  await page.evaluate(() => history.back());
  await expect.poll(() => page.evaluate(() => CSS.highlights.size)).toBe(21);
  await page.locator("#note-black").evaluate(n => n.remove());
  await expect.poll(() => page.evaluate(() => CSS.highlights.size)).toBe(20);
  await expect(second.locator("article")).toHaveCount(23);
  second.once("dialog", dialog => dialog.accept());
  await second.locator("article").filter({ hasText:"Reattached on the page" }).getByText("Delete").click();
  await expect(second.locator("article")).toHaveCount(22);
  console.log("PASS: 21 annotation combinations, legacy retention, projects, webpage/project views, Markdown copy/export, translucent hover preview, storage location, JSON downloads, restart and restoration.");
} finally {
  await context?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 5 });
}
