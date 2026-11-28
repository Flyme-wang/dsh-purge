// Push a local directory to a GitHub repo through the REST API (Git Data API),
// for networks where `git push` to github.com is reset but api.github.com works.
//
// Usage:
//   $env:GH_TOKEN_API = "<token>"
//   node push-via-api.mjs <owner/repo> <localDir> [branch] [message]
//
// Behaviours:
//   - creates blobs for every file (base64), a tree, one commit, then moves the branch ref
//   - executable bit (100755) for *.sh, *.ps1, and files under bin/ and scripts/
//   - skips .git, node_modules, *.tgz, *.bak, *.orig
//   - idempotent-ish: if the branch exists it is fast-forwarded by adding the new commit on top

import fs from "node:fs";
import path from "node:path";

const [repo, dirArg, branchArg, messageArg] = process.argv.slice(2);
if (!repo || !dirArg) {
  console.error("usage: node push-via-api.mjs owner/repo localDir [branch] [message]");
  process.exit(2);
}
const token = process.env.GH_TOKEN_API;
if (!token) {
  console.error("GH_TOKEN_API is not set");
  process.exit(2);
}
const dir = path.resolve(dirArg);
const branch = branchArg || "main";
const message = messageArg || `Sync ${new Date().toISOString()}`;
const API = "https://api.github.com";

const SKIP_DIRS = new Set([".git", "node_modules"]);
const SKIP_EXT = new Set([".tgz", ".bak", ".orig"]);

function walk(root) {
  const out = [];
  const rec = (cur) => {
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      const rel = path.relative(root, full).replace(/\\/g, "/");
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        rec(full);
        continue;
      }
      if (!entry.isFile()) continue;
      if (SKIP_EXT.has(path.extname(entry.name).toLowerCase())) continue;
      if (entry.name.endsWith(".dshpurge.bak")) continue;
      if (/\.bak(-|$)/i.test(entry.name)) continue; // mirrors .gitignore (*.bak, *.bak-*)
      out.push({ full, rel });
    }
  };
  rec(root);
  return out;
}

const isExec = (rel) =>
  /\.(sh|ps1)$/i.test(rel) || /^bin\//.test(rel) || /^scripts\/.*\.(sh|mjs)$/i.test(rel);

async function api(method, url, body) {
  const res = await fetch(url.startsWith("http") ? url : API + url, {
    method,
    headers: {
      Authorization: `token ${token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "dsh-purge-backup",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* keep text */ }
  if (!res.ok) {
    const err = new Error(`${method} ${url} -> ${res.status} ${text.slice(0, 400)}`);
    err.status = res.status;
    throw err;
  }
  return json;
}

const files = walk(dir);
console.log(`files to push: ${files.length}`);

// 1) blobs (small concurrency)
const LIMIT = 6;
const entries = new Array(files.length);
let cursor = 0;
async function worker() {
  while (true) {
    const i = cursor++;
    if (i >= files.length) return;
    const f = files[i];
    const buf = fs.readFileSync(f.full);
    const blob = await api("POST", `/repos/${repo}/git/blobs`, {
      content: buf.toString("base64"),
      encoding: "base64",
    });
    entries[i] = {
      path: f.rel,
      mode: isExec(f.rel) ? "100755" : "100644",
      type: "blob",
      sha: blob.sha,
    };
    if ((i + 1) % 25 === 0 || i + 1 === files.length) {
      console.log(`  blobs ${i + 1}/${files.length}`);
    }
  }
}
await Promise.all(Array.from({ length: LIMIT }, worker));

// 2) tree
const tree = await api("POST", `/repos/${repo}/git/trees`, { tree: entries });
console.log(`tree ${tree.sha} entries=${tree.tree.length}`);

// 3) parent (if branch already exists)
let parents = [];
try {
  const ref = await api("GET", `/repos/${repo}/git/ref/heads/${branch}`);
  parents = [ref.object.sha];
  console.log(`existing ${branch} head: ${ref.object.sha}`);
} catch (e) {
  if (e.status !== 404) throw e;
  console.log(`no existing ${branch} ref (first push)`);
}

const commit = await api("POST", `/repos/${repo}/git/commits`, { message, tree: tree.sha, parents });
console.log(`commit ${commit.sha}`);

// 4) move / create ref
try {
  await api("PATCH", `/repos/${repo}/git/refs/heads/${branch}`, { sha: commit.sha, force: false });
  console.log(`ref heads/${branch} updated`);
} catch (e) {
  if (e.status !== 422 && e.status !== 404) throw e;
  await api("POST", `/repos/${repo}/git/refs`, { ref: `refs/heads/${branch}`, sha: commit.sha });
  console.log(`ref heads/${branch} created`);
}

console.log(JSON.stringify({ repo, branch, commit: commit.sha, tree: tree.sha, files: files.length }));
