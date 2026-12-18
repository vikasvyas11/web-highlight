const {
  colors, DEFAULT_PROJECT, PROJECTS_KEY, ACTIVE_PROJECT_KEY, GROUP_BY_KEY,
  element, key, normalizeProject, projectOf, mergeProjects, saveProjects, addProject
} = Underlight;
const $ = id => document.getElementById(id);
const labels = { all: "All annotations", highlight: "Highlights", underline: "Underlines", note: "Notes" };
let records = [], projects = [DEFAULT_PROJECT], kind = "all", groupBy = "page", editing, sequence = 0, copyTimer;

$("storage-folder").textContent = "Local Extension Settings/" + chrome.runtime.id;
for (const name of Object.keys(colors)) $("color").add(new Option(name[0].toUpperCase() + name.slice(1), name));
for (const [value, label] of Object.entries(labels)) {
  const tab = element("button", label);
  tab.type = "button";
  tab.onclick = () => { kind = value; render(); };
  tab.dataset.kind = value;
  $("kinds").append(tab);
}
for (const btn of $("group-by").querySelectorAll("button")) {
  btn.onclick = () => {
    groupBy = btn.dataset.group === "project" ? "project" : "page";
    chrome.storage.local.set({ [GROUP_BY_KEY]: groupBy }).catch(() => {});
    render();
  };
}

function edit(item) {
  editing = item;
  $("body").value = item.note;
  $("edit-error").textContent = "";
  $("edit").showModal();
  $("body").focus();
}
$("cancel").onclick = () => $("edit").close();
$("edit").querySelector("form").onsubmit = async event => {
  event.preventDefault();
  const note = $("body").value.trim();
  if (!note) { $("edit-error").textContent = "Write a note before saving."; return; }
  try {
    const id = key(editing);
    const current = (await chrome.storage.local.get(id))[id];
    if (!current) { $("edit").close(); return; }
    await chrome.storage.local.set({ [id]: { ...current, note } });
    $("edit").close();
  } catch (e) { $("edit-error").textContent = e.message; }
};

function syncProjectFilter() {
  const select = $("project");
  const current = select.value;
  select.replaceChildren(new Option("All projects", ""));
  for (const name of projects) select.add(new Option(name, name));
  select.value = projects.includes(current) ? current : "";
}

function card(item) {
  const row = element("article");
  row.style.setProperty("--color", colors[item.color]);
  const meta = element("div", undefined, "meta");
  const date = new Date(item.created);
  const time = element("time", date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }));
  time.dateTime = date.toISOString();
  meta.append(element("i", undefined, "dot"), element("span", item.color + " " + item.kind), time);
  row.append(meta, element("blockquote", item.anchor.exact));
  if (item.kind === "note") row.append(element("p", item.note, "note"));

  const actions = element("div", undefined, "actions");
  const picker = element("label", undefined, "project-picker");
  picker.append(element("span", "Project"));
  const projectSelect = element("select", undefined, "card-project");
  projectSelect.setAttribute("aria-label", "Project");
  const assigned = projectOf(item);
  for (const name of mergeProjects(projects, [{ project: assigned }])) {
    projectSelect.add(new Option(name, name));
  }
  projectSelect.value = assigned;
  projectSelect.onchange = async () => {
    const nextProject = normalizeProject(projectSelect.value);
    try {
      const id = key(item);
      const current = (await chrome.storage.local.get(id))[id];
      if (current) await chrome.storage.local.set({ [id]: { ...current, project: nextProject } });
    } catch (e) { $("error").textContent = e.message; }
  };
  picker.append(projectSelect);
  actions.append(picker);

  if (item.kind === "note") {
    const button = element("button", "Edit note");
    button.type = "button";
    button.onclick = () => edit(item);
    actions.append(button);
  }
  const remove = element("button", "Delete");
  remove.type = "button";
  remove.onclick = async () => {
    if (!window.confirm("Delete this annotation from Underlight?")) return;
    try { await chrome.storage.local.remove(key(item)); }
    catch (e) { $("error").textContent = e.message; }
  };
  actions.append(remove);
  row.append(actions);
  return row;
}

function pageSection(url, items, headingTag = "h2", extraClass = "") {
  const group = element("section", undefined, ("page " + extraClass).trim());
  const heading = element(headingTag);
  const link = element("a", items[0].title || url);
  if (/^https?:\/\//i.test(url)) { link.href = url; link.target = "_blank"; link.rel = "noopener noreferrer"; }
  heading.append(link);
  group.append(heading, element("p", url, "address"));
  for (const item of items) group.append(card(item));
  return group;
}

function formatLink(title, url) {
  const safeTitle = String(title || url).replaceAll("[", "\\[").replaceAll("]", "\\]");
  const safeUrl = String(url).replaceAll("(", "%28").replaceAll(")", "%29").replaceAll(" ", "%20");
  return `[${safeTitle}](${safeUrl})`;
}

function quoteLines(text) {
  return String(text ?? "").split(/\r?\n/).map(line => "> " + line).join("\n");
}

function formatAnnotationMd(item, includeProject) {
  const kindLabel = item.kind[0].toUpperCase() + item.kind.slice(1);
  const colorLabel = item.color[0].toUpperCase() + item.color.slice(1);
  const dateLabel = new Date(item.created).toISOString().slice(0, 10);
  const details = [colorLabel];
  if (includeProject) details.push("Project: " + projectOf(item));
  details.push(dateLabel);
  const parts = [quoteLines(item.anchor.exact), "", `**${kindLabel}** (${details.join(" · ")})`];
  if (item.note) parts.push("", item.note);
  return parts.join("\n");
}

function formatMarkdown(matches, { groupBy: mode, projectFilter, exportedAt }) {
  const dateStr = exportedAt.slice(0, 10);
  const heading = projectFilter ? `# Underlight Notes — ${projectFilter}` : "# Underlight Notes";
  const pageCount = new Set(matches.map(m => m.url)).size;
  const projectCount = new Set(matches.map(projectOf)).size;
  const lines = [
    heading,
    "",
    `Exported ${dateStr} · ${matches.length} ${matches.length === 1 ? "annotation" : "annotations"} across ${pageCount} ${pageCount === 1 ? "page" : "pages"} and ${projectCount} ${projectCount === 1 ? "project" : "projects"}.`
  ];
  if (mode === "project") {
    const byProject = Map.groupBy(matches, projectOf);
    let firstProject = true;
    for (const [proj, pItems] of byProject) {
      if (!firstProject) lines.push("", "---");
      firstProject = false;
      lines.push("", `## ${proj}`);
      for (const [url, items] of Map.groupBy(pItems, item => item.url)) {
        lines.push("", `### ${formatLink(items[0].title, url)}`);
        for (const item of items) lines.push("", formatAnnotationMd(item, false));
      }
    }
  } else {
    let firstPage = true;
    for (const [url, items] of Map.groupBy(matches, item => item.url)) {
      if (!firstPage) lines.push("", "---");
      firstPage = false;
      lines.push("", `## ${formatLink(items[0].title, url)}`);
      for (const item of items) lines.push("", formatAnnotationMd(item, true));
    }
  }
  return lines.join("\n") + "\n";
}

function downloadFile(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

function exportAnnotations(groups) {
  const exportedAt = new Date().toISOString();
  const pages = Array.from(groups, ([url, items]) => ({
    title: items[0].title,
    url,
    annotations: items.map(item => ({
      id: item.id,
      type: item.kind,
      color: item.color,
      project: projectOf(item),
      quote: item.anchor.exact,
      note: item.note || null,
      createdAt: new Date(item.created).toISOString()
    }))
  }));
  const data = { format: "underlight-research", schemaVersion: 1, exportedAt, pages };
  downloadFile(JSON.stringify(data, null, 2) + "\n", "underlight-research-" + exportedAt.slice(0, 10) + ".json", "application/json;charset=utf-8");
}

function exportMarkdown(markdown, exportedAt) {
  downloadFile(markdown, "underlight-notes-" + exportedAt.slice(0, 10) + ".md", "text/markdown;charset=utf-8");
}

async function copyMarkdown(markdown, count) {
  try {
    await navigator.clipboard.writeText(markdown);
  } catch {
    const area = document.createElement("textarea");
    area.value = markdown;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    if (!ok) throw new Error("Clipboard write was blocked.");
  }
  clearTimeout(copyTimer);
  $("copy-md").textContent = "Copied!";
  $("status").textContent = `Copied Markdown for ${count} ${count === 1 ? "annotation" : "annotations"}.`;
  copyTimer = setTimeout(() => { $("copy-md").textContent = "Copy Markdown"; }, 2000);
}

function render() {
  for (const tab of $("kinds").children) tab.setAttribute("aria-pressed", String(tab.dataset.kind === kind));
  for (const btn of $("group-by").querySelectorAll("button")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.group === groupBy));
  }
  const query = $("search").value.trim().toLowerCase();
  const color = $("color").value;
  const projectFilter = $("project").value;
  const matches = records.filter(item =>
    (kind === "all" || item.kind === kind) &&
    (!color || item.color === color) &&
    (!projectFilter || projectOf(item) === projectFilter) &&
    [item.title, item.url, item.anchor.exact, item.note, projectOf(item)].some(s => s?.toLowerCase().includes(query))
  );
  const pageGroups = Map.groupBy(matches, item => item.url);
  const projectGroups = Map.groupBy(matches, projectOf);

  $("export").disabled = !matches.length;
  $("export-md").disabled = !matches.length;
  $("copy-md").disabled = !matches.length;
  $("export").title = "Download the " + matches.length + " displayed annotations for a research agent";
  $("export").onclick = () => exportAnnotations(pageGroups);
  $("export-md").onclick = () => {
    const exportedAt = new Date().toISOString();
    exportMarkdown(formatMarkdown(matches, { groupBy, projectFilter, exportedAt }), exportedAt);
  };
  $("copy-md").onclick = () => {
    const exportedAt = new Date().toISOString();
    copyMarkdown(formatMarkdown(matches, { groupBy, projectFilter, exportedAt }), matches.length)
      .catch(e => { $("error").textContent = "Could not copy Markdown. " + e.message; });
  };

  const filtered = kind !== "all" || color || projectFilter || query;
  const count = matches.length, pages = pageGroups.size, projCount = projectGroups.size;
  $("summary").textContent = count + (filtered ? " matching annotation" : " saved annotation") + (count === 1 ? "" : "s") +
    " across " + pages + (pages === 1 ? " page" : " pages") +
    " and " + projCount + (projCount === 1 ? " project" : " projects");

  const result = document.createDocumentFragment();
  if (!count) {
    const empty = element("div", undefined, "empty");
    const icon = element("img"); icon.src = "icons/48.png"; icon.alt = "";
    empty.append(icon, element("h2", filtered ? "No matching annotations" : "Save your first passage"),
      element("p", filtered ? "Try another search or filter." : "Select text on a webpage, then choose Highlight, Underline, or Note."));
    result.append(empty);
  } else if (groupBy === "project") {
    for (const [proj, pItems] of projectGroups) {
      const section = element("section", undefined, "project-group");
      const header = element("div", undefined, "project-header");
      const byPage = Map.groupBy(pItems, item => item.url);
      header.append(
        element("h2", proj),
        element("span", `${pItems.length} ${pItems.length === 1 ? "annotation" : "annotations"} · ${byPage.size} ${byPage.size === 1 ? "page" : "pages"}`, "project-count")
      );
      section.append(header);
      for (const [url, items] of byPage) section.append(pageSection(url, items, "h3", "subpage"));
      result.append(section);
    }
  } else {
    for (const [url, items] of pageGroups) result.append(pageSection(url, items, "h2"));
  }
  $("results").replaceChildren(result);
}

function renderProjectDialog() {
  const list = $("project-list");
  list.replaceChildren();
  const counts = new Map();
  for (const r of records) {
    const p = projectOf(r);
    counts.set(p, (counts.get(p) || 0) + 1);
  }
  for (const name of projects) {
    const li = element("li");
    const count = counts.get(name) || 0;
    li.append(
      element("strong", name),
      element("span", `${count} ${count === 1 ? "annotation" : "annotations"}`, "project-meta")
    );
    if (name === DEFAULT_PROJECT) {
      li.append(element("span", "Built-in", "built-in"));
    } else {
      const remove = element("button", "Remove");
      remove.type = "button";
      remove.onclick = async () => {
        const msg = count
          ? `Remove "${name}"? Its ${count} ${count === 1 ? "annotation" : "annotations"} will move to ${DEFAULT_PROJECT}.`
          : `Remove project "${name}"?`;
        if (!window.confirm(msg)) return;
        try {
          const updates = {};
          for (const item of records) {
            if (projectOf(item) === name) updates[key(item)] = { ...item, project: DEFAULT_PROJECT };
          }
          if (Object.keys(updates).length) await chrome.storage.local.set(updates);
          const remaining = projects.filter(p => p !== name);
          await saveProjects(remaining);
          const active = (await chrome.storage.local.get(ACTIVE_PROJECT_KEY))[ACTIVE_PROJECT_KEY];
          if (active === name) await chrome.storage.local.set({ [ACTIVE_PROJECT_KEY]: DEFAULT_PROJECT });
          if ($("project").value === name) $("project").value = "";
          await refresh();
        } catch (e) { $("project-error").textContent = e.message; }
      };
      li.append(remove);
    }
    list.append(li);
  }
}

$("manage-projects").onclick = () => {
  $("project-error").textContent = "";
  $("new-project-name").value = "";
  renderProjectDialog();
  $("projects-dialog").showModal();
  $("new-project-name").focus();
};
$("projects-close").onclick = () => $("projects-dialog").close();
$("project-form").onsubmit = async event => {
  event.preventDefault();
  const raw = $("new-project-name").value.trim().replace(/\s+/g, " ");
  if (!raw) { $("project-error").textContent = "Enter a project name."; return; }
  if (projects.some(p => p.toLowerCase() === raw.toLowerCase())) {
    $("project-error").textContent = `Project "${raw}" already exists.`;
    return;
  }
  try {
    await addProject(raw);
    $("new-project-name").value = "";
    $("project-error").textContent = "";
    await refresh();
  } catch (e) { $("project-error").textContent = e.message; }
};

async function refresh() {
  const version = ++sequence;
  try {
    const data = await chrome.storage.local.get(null);
    if (version !== sequence) return;
    records = Object.entries(data)
      .filter(([id]) => id.startsWith("annotation:"))
      .map(([, v]) => v)
      .sort((a, b) => b.created - a.created);
    projects = mergeProjects(data[PROJECTS_KEY], records);
    groupBy = data[GROUP_BY_KEY] === "project" ? "project" : "page";
    syncProjectFilter();
    render();
    if ($("projects-dialog").open) renderProjectDialog();
  } catch (e) { $("error").textContent = "Could not load the library. " + e.message; }
}

$("search").oninput = render;
$("color").onchange = render;
$("project").onchange = render;
chrome.storage.onChanged.addListener((changes, area) => { if (area === "local") refresh(); });
refresh();
