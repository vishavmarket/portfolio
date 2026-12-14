// The few GitHub API calls the site needs. Data lives on the "data" branch, always encrypted.
const [pagesOwner] = location.hostname.endsWith(".github.io") ? location.hostname.split(".") : [null];
export const REPO = pagesOwner
  ? `${pagesOwner}/${location.pathname.split("/").filter(Boolean)[0]}`
  : "vishavmarket/portfolio";
const DATA = "data";
let token = "";
export const setToken = (value) => { token = value || ""; };
export const hasToken = () => Boolean(token);

async function api(path, options = {}) {
  const headers = { Accept: "application/vnd.github+json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`https://api.github.com/repos/${REPO}${path}`, { ...options, headers, cache: "no-store" });
  if (response.ok) return response.status === 204 ? null : response.json();
  const detail = (await response.json().catch(() => ({}))).message || response.statusText;
  const error = new Error(`GitHub: ${detail} (${response.status})`);
  error.status = response.status;
  throw error;
}

export async function readFile(name) {
  try {
    const file = await api(`/contents/${name}?ref=${DATA}`);
    // Files over 1 MB come without their content: fetch them as a blob instead.
    const content = file.content || (await api(`/git/blobs/${file.sha}`)).content;
    return { sha: file.sha, text: atob(content.replace(/\n/g, "")) };
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

async function ensureDataBranch() {
  try {
    await api(`/git/ref/heads/${DATA}`);
  } catch (error) {
    if (error.status !== 404) throw error;
    const main = await api("/git/ref/heads/main");
    await api("/git/refs", { method: "POST", body: JSON.stringify({ ref: `refs/heads/${DATA}`, sha: main.object.sha }) });
  }
}

// `sha` is the version being replaced; GitHub refuses the write if the file changed meanwhile.
export async function writeFile(name, content, sha) {
  if (!sha) await ensureDataBranch();
  const body = { message: `Update ${name}`, content: btoa(content), branch: DATA, ...(sha ? { sha } : {}) };
  const result = await api(`/contents/${name}`, { method: "PUT", body: JSON.stringify(body) });
  return result.content.sha;
}

export const startPriceUpdate = () =>
  api("/actions/workflows/update-prices.yml/dispatches", { method: "POST", body: JSON.stringify({ ref: "main" }) });

export async function latestRun() {
  const runs = await api("/actions/workflows/update-prices.yml/runs?per_page=1");
  return runs.workflow_runs[0] || null;
}
