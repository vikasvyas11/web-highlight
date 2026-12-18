const Underlight = (() => {
  const colors = {
    yellow: "#f6dc66", orange: "#ffa760", pink: "#f59bc9", red: "#f67d79",
    green: "#91d399", blue: "#8abaf7", black: "#262626"
  };

  const DEFAULT_PROJECT = "Default";
  const PROJECTS_KEY = "underlight:projects";
  const ACTIVE_PROJECT_KEY = "underlight:activeProject";
  const GROUP_BY_KEY = "underlight:libraryGroupBy";

  function pageUrl(address) {
    const url = new URL(address);
    url.username = "";
    url.password = "";
    if (!/^#!?\//.test(url.hash)) url.hash = "";
    return url.href;
  }

  const prefix = url => "annotation:" + encodeURIComponent(url) + ":";
  const key = item => prefix(item.url) + item.id;

  async function loadPage(url) {
    const keys = (await chrome.storage.local.getKeys()).filter(k => k.startsWith(prefix(url)));
    return Object.values(await chrome.storage.local.get(keys));
  }

  function normalizeProject(name) {
    const cleaned = String(name ?? "").trim().replace(/\s+/g, " ");
    return cleaned || DEFAULT_PROJECT;
  }

  function projectOf(item) {
    return normalizeProject(item?.project);
  }

  function mergeProjects(list = [], records = []) {
    const seen = new Set([DEFAULT_PROJECT.toLowerCase()]);
    const merged = [DEFAULT_PROJECT];
    const candidates = [
      ...(Array.isArray(list) ? list : []),
      ...(Array.isArray(records) ? records.map(r => r?.project) : [])
    ];
    for (const raw of candidates) {
      const name = normalizeProject(raw);
      const lower = name.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      merged.push(name);
    }
    return merged;
  }

  async function loadProjects(records = []) {
    const res = await chrome.storage.local.get(PROJECTS_KEY);
    return mergeProjects(res[PROJECTS_KEY], records);
  }

  async function saveProjects(list) {
    const merged = mergeProjects(list);
    await chrome.storage.local.set({ [PROJECTS_KEY]: merged });
    return merged;
  }

  async function addProject(name) {
    const normalized = normalizeProject(name);
    const current = await loadProjects();
    const existing = current.find(p => p.toLowerCase() === normalized.toLowerCase());
    if (existing) return existing;
    await saveProjects([...current, normalized]);
    return normalized;
  }

  async function loadActiveProject() {
    const res = await chrome.storage.local.get([ACTIVE_PROJECT_KEY, PROJECTS_KEY]);
    const list = mergeProjects(res[PROJECTS_KEY]);
    const candidate = normalizeProject(res[ACTIVE_PROJECT_KEY]);
    const match = list.find(p => p.toLowerCase() === candidate.toLowerCase());
    return match || DEFAULT_PROJECT;
  }

  async function setActiveProject(name) {
    const canonical = await addProject(name);
    await chrome.storage.local.set({ [ACTIVE_PROJECT_KEY]: canonical });
    return canonical;
  }

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  return {
    colors,
    DEFAULT_PROJECT,
    PROJECTS_KEY,
    ACTIVE_PROJECT_KEY,
    GROUP_BY_KEY,
    pageUrl,
    prefix,
    key,
    loadPage,
    normalizeProject,
    projectOf,
    mergeProjects,
    loadProjects,
    saveProjects,
    addProject,
    loadActiveProject,
    setActiveProject,
    element
  };
})();
