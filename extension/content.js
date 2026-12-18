(() => {
  const {
    colors, DEFAULT_PROJECT, PROJECTS_KEY, ACTIVE_PROJECT_KEY,
    pageUrl, key, loadPage, normalizeProject, projectOf, mergeProjects,
    loadProjects, addProject, loadActiveProject, setActiveProject, element
  } = Underlight;
  const anchors = UnderlightAnchors;
  if (!document.body || document.contentType !== "text/html" && document.contentType !== "application/xhtml+xml") return;
  let url = pageUrl(location.href), color = "yellow", items = [], ranges = new Map();
  let projects = [DEFAULT_PROJECT], activeProject = DEFAULT_PROJECT, draftProject = DEFAULT_PROJECT;
  let generation = 0, repaintTimer, host, root, panel, draft, newDraft, mode, activeRect, busy = false;
  let hoverHost, hoverRoot, hoverCard, hoveredId, hoverTimer, hoverFrame, pointerInPreview = false;

  function closePreview() {
    clearTimeout(hoverTimer);
    hoverTimer = null;
    hoverHost?.remove();
    hoverHost = hoverRoot = hoverCard = hoveredId = null;
    pointerInPreview = false;
  }

  function scheduleClosePreview() {
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => {
      if (!pointerInPreview) closePreview();
    }, 180);
  }

  function close() {
    host?.remove();
    host = panel = root = draft = activeRect = mode = null;
  }

  function paint() {
    clearTimeout(repaintTimer);
    repaintTimer = null;
    const groups = new Map();
    ranges = new Map();
    if (items.length && document.body) {
      const idx = anchors.index();
      for (const item of items) {
        const range = anchors.resolve(item.anchor, idx);
        if (!range) continue;
        ranges.set(item.id, range);
        const name = "underlight-" + item.kind + "-" + item.color;
        if (!groups.has(name)) groups.set(name, new Highlight());
        groups.get(name).add(range);
      }
    }
    for (const kind of ["highlight", "underline", "note"]) {
      for (const name of Object.keys(colors)) {
        const id = "underlight-" + kind + "-" + name;
        if (groups.has(id)) CSS.highlights.set(id, groups.get(id));
        else CSS.highlights.delete(id);
      }
    }
  }

  async function refreshProjects() {
    try {
      const [list, active] = await Promise.all([loadProjects(items), loadActiveProject()]);
      projects = list;
      activeProject = active;
    } catch {
      projects = mergeProjects(projects, items);
    }
  }

  async function refresh() {
    const version = ++generation;
    try {
      const result = await loadPage(url);
      if (version !== generation) return;
      items = result;
      await refreshProjects();
      if (version !== generation) return;
      paint();
    } catch (error) {
      console.warn("Underlight could not load this page's annotations.", error.message);
    }
  }
  function navigate() {
    const next = pageUrl(location.href);
    if (url === next) return;
    url = next;
    close();
    closePreview();
    items = [];
    paint();
    refresh();
  }
  window.navigation?.addEventListener("currententrychange", navigate);
  window.addEventListener("pageshow", () => { navigate(); refresh(); });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (draft && !newDraft && changes[key(draft)] && !busy) close();
    if (hoveredId && Object.keys(changes).some(k => k.endsWith(":" + hoveredId))) closePreview();
    if (changes[PROJECTS_KEY] || changes[ACTIVE_PROJECT_KEY]) refreshProjects();
    if (Object.keys(changes).some(k => k.startsWith(Underlight.prefix(url)))) refresh();
  });
  new MutationObserver(changes => {
    if (!items.length || repaintTimer) return;
    if (changes.every(c => c.type === "childList" && [...c.addedNodes, ...c.removedNodes].every(n => n.localName === "underlight-panel" || n.localName === "underlight-preview"))) return;
    repaintTimer = setTimeout(() => { repaintTimer = null; paint(); }, 180);
  }).observe(document.documentElement, { childList: true, characterData: true, subtree: true });
  refresh();

  const styles = `
    :host { color-scheme: light; }
    * { box-sizing: border-box; }
    .panel { background: radial-gradient(ellipse at 90% 0%, #fce4f2, transparent 62%), linear-gradient(130deg,#e4edff,#fff 66%);
      color: #252449; border: 1px solid #afaed2; border-radius: 14px;
      box-shadow: 0 8px 32px #20154e38; padding: 12px; width: max-content; max-width: min(330px, calc(100vw - 16px));
      max-height: calc(100vh - 16px); overflow: auto; font: 14px/1.4 system-ui,sans-serif; text-align: left; }
    .row,.palette { display:flex; align-items:center; flex-wrap:wrap; gap:4px; }
    .palette { border-bottom:1px solid #cfcee5; padding: 2px 2px 10px; margin-bottom:6px; gap:7px; }
    .identity { margin-bottom:8px; font-weight:700; letter-spacing:-.02em; display:flex; align-items:center; gap:6px; }
    .identity::before { content:""; width:15px; height:15px; border-radius:5px; background:conic-gradient(from 55deg at 65% 38%,#efa3d4,#a787ec,#526fef,#2d46a7,#97aaff,#efa3d4); }
    button { font: 600 12px/1.3 system-ui,sans-serif; cursor:pointer; background:transparent; color:#25251f;
      padding:7px 8px; border:0; border-radius:5px; }
    button:hover { background:#e3e1f8; } button:focus-visible,textarea:focus-visible {outline:2px solid #6050bd;outline-offset:1px;}
    .palette button { width:22px;height:22px;background:var(--swatch);border:1px solid #0002;border-radius:50%;padding:0;}
    .palette [aria-pressed=true] { outline:2px solid #302f29;outline-offset:2px; }
    header { display:flex;justify-content:space-between;align-items:center;margin-bottom:7px;font-weight:700; }
    textarea { width:min(272px,100%); min-width:210px; height:76px; display:block; font:14px/1.45 system-ui,sans-serif;
      padding:8px;resize:vertical;background:white;color:#24241e;border:1px solid #bbb9ac;border-radius:6px;margin:7px 0; }
    .primary { background:#38376e;color:#fff; } .primary:hover { background:#525292; }
    .error {max-width:260px;color:#93352c;} .error:empty {display:none;}
    .project-row { display:flex; align-items:center; gap:6px; margin-bottom:8px; }
    .project-row label { font-size:12px; font-weight:600; color:#4b4973; }
    .project-select { flex:1; min-width:0; font:12px/1.3 system-ui,sans-serif; padding:5px 7px; border:1px solid #bbb9d2; border-radius:6px; background:#fff; color:#252449; }
    .project-add { padding:4px 9px; border:1px solid #bbb9d2; background:#fff; font-weight:700; }
    .new-project { display:flex; align-items:center; gap:6px; margin-bottom:8px; }
    .new-project input { flex:1; min-width:0; font:12px/1.3 system-ui,sans-serif; padding:5px 8px; border:1px solid #bbb9d2; border-radius:6px; background:#fff; color:#252449; }
    .project-select:focus-visible,.new-project input:focus-visible { outline:2px solid #6050bd; outline-offset:1px; }
  `;

  const previewStyles = `
    :host { color-scheme: light; }
    * { box-sizing: border-box; }
    .preview {
      background: radial-gradient(ellipse at 92% 0%, rgba(252, 224, 241, 0.80), rgba(255, 255, 255, 0) 64%), linear-gradient(135deg, rgba(232, 239, 255, 0.82), rgba(255, 255, 255, 0.78));
      backdrop-filter: blur(10px) saturate(1.15);
      -webkit-backdrop-filter: blur(10px) saturate(1.15);
      opacity: 0.90;
      transition: opacity 120ms ease;
      color: #1f1e42;
      border: 1px solid rgba(154, 152, 202, 0.72);
      border-left: 4px solid var(--swatch);
      border-radius: 12px;
      box-shadow: 0 10px 28px rgba(32, 21, 78, 0.18);
      padding: 10px 12px;
      width: max-content;
      min-width: 190px;
      max-width: min(320px, calc(100vw - 16px));
      font: 13px/1.45 system-ui, sans-serif;
      text-align: left;
    }
    .preview:hover { opacity: 0.95; }
    .preview-head { display:flex; align-items:center; gap:6px; margin-bottom:6px; font-size:11px; font-weight:700; color:#42406c; }
    .dot { width:8px; height:8px; border-radius:50%; background:var(--swatch); border:1px solid #0002; flex:none; }
    .pill { background:rgba(228, 231, 255, 0.85); color:#2c2a59; border-radius:999px; padding:1px 7px; font-size:10px; font-weight:700; max-width:140px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .edit-btn { margin-left:auto; font:600 11px/1.2 system-ui,sans-serif; cursor:pointer; border:0; border-radius:5px; padding:3px 7px; background:rgba(56,55,110,0.1); color:#252449; }
    .edit-btn:hover { background:rgba(56,55,110,0.2); }
    .preview-body { white-space:pre-wrap; overflow-wrap:anywhere; max-height:200px; overflow:auto; color:#1f1e42; }
  `;

  function placeElement(targetHost, targetBox, rect) {
    if (!targetHost || !targetBox || !rect) return;
    const { width, height } = targetBox.getBoundingClientRect();
    const x = Math.max(8, Math.min(rect.left, innerWidth - width - 8));
    const y = rect.bottom + height + 16 <= innerHeight ? rect.bottom + 8 : Math.max(8, rect.top - height - 8);
    targetHost.style.setProperty("left", x + "px", "important");
    targetHost.style.setProperty("top", y + "px", "important");
  }

  function place() {
    placeElement(host, panel, activeRect);
  }

  function show(rect) {
    closePreview();
    host?.remove();
    activeRect = rect;
    host = document.createElement("underlight-panel");
    host.style.cssText = "all:initial!important;position:fixed!important;display:block!important;z-index:2147483647!important;direction:ltr!important;";
    root = host.attachShadow({ mode: "closed" });
    panel = element("section", undefined, "panel");
    panel.setAttribute("aria-label", "Underlight annotation");
    const style = element("style", styles);
    root.append(style, panel);
    document.documentElement.append(host);
  }

  function button(label, onClick, parent, className) {
    const b = element("button", label, className);
    b.type = "button";
    b.addEventListener("click", onClick);
    parent.append(b);
    return b;
  }

  function palette() {
    const row = element("div", undefined, "palette");
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", "Annotation color");
    panel.append(row);
    for (const [name, hex] of Object.entries(colors)) {
      const swatch = button("", () => {
        color = name;
        for (const other of row.children) other.setAttribute("aria-pressed", String(other === swatch));
      }, row);
      swatch.title = name;
      swatch.setAttribute("aria-label", name);
      swatch.setAttribute("aria-pressed", String(color === name));
      swatch.style.setProperty("--swatch", hex);
    }
  }

  function selectionRange() {
    const selection = window.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed || document.activeElement?.matches("input,textarea,[contenteditable=true]")) return null;
    const range = selection.getRangeAt(0);
    const container = range.commonAncestorContainer;
    if ((container.parentElement?.closest(anchors.excluded)) || container.getRootNode() !== document) return null;
    return range;
  }

  function projectControl(isNew) {
    const row = element("div", undefined, "project-row");
    const label = element("label", "Project");
    const select = element("select", undefined, "project-select");
    select.setAttribute("aria-label", "Project");
    function fillOptions(selected) {
      const list = mergeProjects(projects, [{ project: selected }]);
      select.replaceChildren();
      for (const name of list) select.add(new Option(name, name));
      select.value = normalizeProject(selected);
    }
    fillOptions(draftProject);
    select.addEventListener("change", () => {
      draftProject = select.value;
      if (isNew) {
        activeProject = draftProject;
        setActiveProject(draftProject).catch(() => {});
      }
    });
    let addRow = null;
    const plus = button("+", () => {
      if (addRow) { addRow.remove(); addRow = null; place(); return; }
      addRow = element("div", undefined, "new-project");
      const input = element("input");
      input.type = "text";
      input.setAttribute("aria-label", "New project name");
      input.placeholder = "New project name";
      async function submitNew() {
        const cleaned = input.value.trim().replace(/\s+/g, " ");
        const err = panel.querySelector(".error");
        if (!cleaned) {
          if (err) { err.setAttribute("role", "alert"); err.textContent = "Enter a project name."; }
          input.focus();
          return;
        }
        if (err) err.textContent = "";
        try {
          const canonical = isNew ? await setActiveProject(cleaned) : await addProject(cleaned);
          projects = mergeProjects([...projects, canonical]);
          draftProject = canonical;
          if (isNew) activeProject = canonical;
          fillOptions(canonical);
          addRow?.remove();
          addRow = null;
          place();
        } catch (error) {
          if (err) { err.setAttribute("role", "alert"); err.textContent = "Could not create project. " + error.message; }
        }
      }
      input.addEventListener("keydown", event => {
        if (event.key === "Enter") { event.preventDefault(); submitNew(); }
      });
      addRow.append(input);
      button("Add", submitNew, addRow, "primary");
      row.after(addRow);
      place();
      input.focus({ preventScroll: true });
    }, row, "project-add");
    plus.setAttribute("aria-label", "New project");
    plus.title = "Create a new project";
    row.prepend(label, select);
    panel.append(row);
  }

  function selectionMenu(range) {
    if (!range || !range.toString().trim()) return close();
    const anchor = anchors.capture(range, anchors.index());
    if (!anchor) return close();
    const rect = range.getBoundingClientRect();
    show(rect);
    draft = { id: crypto.randomUUID ? crypto.randomUUID() : [...crypto.getRandomValues(new Uint32Array(4))].join("-"),
      url, title: document.title || location.hostname, anchor, created: Date.now() };
    mode = "select";
    newDraft = true;
    draftProject = activeProject;
    panel.append(element("div", "Underlight", "identity"));
    palette();
    projectControl(true);
    const row = element("div", undefined, "row");
    panel.append(row);
    button("Highlight", () => commit("highlight"), row);
    button("Underline", () => commit("underline"), row);
    button("Note", () => editor("note"), row);
    panel.append(element("div", "", "error"));
    place();
  }

  function editor(kind) {
    mode = "edit";
    panel.replaceChildren();
    const header = element("header", kind === "note" ? "Page note" : kind === "highlight" ? "Highlight" : "Underline");
    panel.append(header);
    button("Close", close, header);
    palette();
    projectControl(newDraft);
    let field;
    if (kind === "note") {
      field = element("textarea");
      field.setAttribute("aria-label", "Note text");
      field.placeholder = "Write a note…";
      field.value = draft.note || "";
      panel.append(field);
    }
    const row = element("div", undefined, "row");
    panel.append(row);
    button("Save", () => commit(kind, field?.value.trim()), row, "primary");
    if (!newDraft) button("Delete", () => commit("delete"), row);
    panel.append(element("div", "", "error"));
    place();
    field?.focus({ preventScroll: true });
  }

  async function commit(kind, note = "") {
    if (busy || !draft || draft.url !== pageUrl(location.href)) return;
    const message = panel.querySelector(".error");
    message.setAttribute("role", "alert");
    if (kind === "note" && !note) { message.textContent = "Write a note before saving."; return; }
    const current = draft;
    const project = normalizeProject(draftProject);
    busy = true;
    try {
      if (kind === "delete") await chrome.storage.local.remove(key(current));
      else await chrome.storage.local.set({ [key(current)]: { ...current, kind, color, note, project } });
      if (draft === current) { close(); window.getSelection()?.removeAllRanges(); }
    } catch (error) {
      message.textContent = "Could not save this change. " + error.message;
    } finally { busy = false; }
  }

  function findNoteAt(x, y) {
    const notes = items.filter(item => item.kind === "note" && item.note).sort((a, b) => b.created - a.created);
    for (const item of notes) {
      const range = ranges.get(item.id);
      if (!range) continue;
      const rect = [...range.getClientRects()].find(r => r.left <= x && x < r.right && r.top <= y && y < r.bottom);
      if (rect) return { item, rect };
    }
    return null;
  }

  function showPreview(item, rect) {
    clearTimeout(hoverTimer);
    hoverTimer = null;
    hoverHost?.remove();
    hoveredId = item.id;
    hoverHost = document.createElement("underlight-preview");
    hoverHost.style.cssText = "all:initial!important;position:fixed!important;display:block!important;z-index:2147483646!important;direction:ltr!important;pointer-events:auto!important;";
    hoverRoot = hoverHost.attachShadow({ mode: "closed" });
    hoverCard = element("aside", undefined, "preview");
    hoverCard.setAttribute("role", "status");
    hoverCard.setAttribute("aria-label", "Note preview");
    hoverCard.style.setProperty("--swatch", colors[item.color] || colors.yellow);

    const head = element("div", undefined, "preview-head");
    head.append(
      element("i", undefined, "dot"),
      element("span", "Note"),
      element("span", projectOf(item), "pill")
    );
    const editBtn = element("button", "Edit", "edit-btn");
    editBtn.type = "button";
    editBtn.addEventListener("click", event => {
      event.stopPropagation();
      closePreview();
      show(rect);
      draft = item;
      newDraft = false;
      color = item.color;
      draftProject = projectOf(item);
      editor(item.kind);
    });
    head.append(editBtn);

    const body = element("div", item.note, "preview-body");
    hoverCard.append(head, body);
    hoverRoot.append(element("style", previewStyles), hoverCard);
    hoverHost.addEventListener("pointerenter", () => {
      pointerInPreview = true;
      clearTimeout(hoverTimer);
      hoverTimer = null;
    });
    hoverHost.addEventListener("pointerleave", () => {
      pointerInPreview = false;
      scheduleClosePreview();
    });
    document.documentElement.append(hoverHost);
    placeElement(hoverHost, hoverCard, rect);
  }

  document.addEventListener("pointerdown", event => {
    if (event.target !== host && !busy && host) close();
    if (event.target !== hoverHost && hoverHost) closePreview();
  }, true);
  document.addEventListener("pointerup", event => {
    if (!event.isTrusted || event.target === host || event.target === hoverHost || event.button !== 0) return;
    const range = selectionRange();
    if (range) selectionMenu(range);
  });
  document.addEventListener("pointermove", event => {
    if (host || event.buttons !== 0 || !items.some(i => i.kind === "note" && i.note)) return;
    if (event.target === hoverHost || pointerInPreview) return;
    const { clientX: x, clientY: y } = event;
    clearTimeout(hoverFrame);
    hoverFrame = setTimeout(() => {
      hoverFrame = 0;
      if (host) return;
      const hit = findNoteAt(x, y);
      if (hit) {
        clearTimeout(hoverTimer);
        hoverTimer = null;
        if (hoveredId !== hit.item.id) showPreview(hit.item, hit.rect);
      } else if (hoverHost && !pointerInPreview) {
        scheduleClosePreview();
      }
    }, 20);
  }, { passive: true });
  document.addEventListener("pointerleave", () => {
    if (hoverHost && !pointerInPreview) scheduleClosePreview();
  });
  document.addEventListener("keyup", event => {
    if (!event.isTrusted || event.target === host || event.target === hoverHost) return;
    if (event.key === "Shift" || (event.ctrlKey && event.key === "a")) {
      selectionMenu(selectionRange());
      if (host) panel.querySelector(".row button")?.focus({ preventScroll: true });
    }
  });
  window.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      if (!busy) close();
      closePreview();
    }
  }, true);
  window.addEventListener("scroll", () => {
    if (mode === "select") close();
    closePreview();
  }, true);
  window.addEventListener("blur", closePreview);
  window.addEventListener("resize", () => { place(); closePreview(); });
  document.addEventListener("click", event => {
    if (!event.isTrusted || event.target === host || event.target === hoverHost || event.ctrlKey || event.metaKey || selectionRange()) return;
    for (const item of [...items].sort((a,b) => Number(b.kind === "note") - Number(a.kind === "note") || b.created - a.created)) {
      const range = ranges.get(item.id);
      if (!range) continue;
      const rect = [...range.getClientRects()].find(r => r.left <= event.clientX && event.clientX < r.right && r.top <= event.clientY && event.clientY < r.bottom);
      if (!rect) continue;
      event.preventDefault();
      show(rect);
      draft = item;
      newDraft = false;
      color = item.color;
      draftProject = projectOf(item);
      editor(item.kind);
      break;
    }
  }, true);
  chrome.runtime.onMessage.addListener(({ action }) => {
    if (!["highlight", "underline", "note"].includes(action)) return;
    selectionMenu(selectionRange());
    if (mode !== "select") return;
    if (action === "note") editor("note"); else commit(action);
  });
})();
