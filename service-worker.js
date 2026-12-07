const BASE_URL = "http://localhost:8080";
const LAUNCHPAD_URLS = ["https://*.launchpad.io/*", "https://*.launchpad.pega.io/*"];

function decodeJwt(token) {
  try {
    const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(payload.padEnd(payload.length + ((4 - (payload.length % 4)) % 4), "=")));
  } catch {
    return null;
  }
}

// Capture the bearer token Launchpad itself sends with its API calls.
// Stored in session storage because the service worker can be stopped at any time.
chrome.webRequest.onBeforeSendHeaders.addListener(
  (details) => {
    const header = details.requestHeaders?.find((h) => h.name.toLowerCase() === "authorization");
    const match = header?.value?.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      return;
    }
    const claims = decodeJwt(match[1]);
    if (claims?.tenant_id) {
      chrome.storage.session.set({ auth: { token: match[1], claims } });
    }
  },
  { urls: LAUNCHPAD_URLS },
  ["requestHeaders", "extraHeaders"]
);

async function getAuth() {
  const { auth } = await chrome.storage.session.get("auth");
  if (!auth) {
    throw new Error("No Launchpad token captured yet. Refresh the Launchpad page and try again.");
  }
  if (auth.claims.exp && auth.claims.exp * 1000 < Date.now()) {
    throw new Error("The captured Launchpad token has expired. Refresh the Launchpad page and try again.");
  }
  return { token: auth.token, isolationId: auth.claims.tenant_id };
}

// Lab Infinity system (phase 2.1). POST/GET /blueprint are still being built,
// so they are mocked here. Set MOCK_LAB_API = false and LAB_BASE_URL once they exist.
const LAB_BASE_URL = "https://lab-infinity.example.com";
const MOCK_LAB_API = true;
const MOCK_IMPORT_DURATION_MS = 30000;
const MOCK_STAGES = [
  { upTo: 10, message: "Uploading blueprint file" },
  { upTo: 20, message: "Decrypting blueprint" },
  { upTo: 35, message: "Validating blueprint structure" },
  { upTo: 55, message: "Creating application rules" },
  { upTo: 70, message: "Generating case types and workflows" },
  { upTo: 85, message: "Configuring data model" },
  { upTo: 99, message: "Finalizing application" }
];

const LAUNCHPAD_HEADERS = {
  Prefer: "messages=Launchpad;version=0-1-0"
};

const log = (...args) => console.log("[Deploy To Prod]", ...args);
const maskToken = (token) => `${token.slice(0, 12)}…${token.slice(-6)}`;

function exportUrl(isolationId, applicationId, branchId) {
  return `${BASE_URL}/v5/isolations/${encodeURIComponent(isolationId)}` +
    `/blueprints/${encodeURIComponent(applicationId)}` +
    `/branches/${encodeURIComponent(branchId)}/export`;
}

function filenameFrom(response, fallback) {
  const header = response.headers.get("Content-Disposition") || "";
  const match = header.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i);
  return match ? decodeURIComponent(match[1]) : fallback;
}

function exportStats(headers) {
  const num = (name) => {
    const value = headers.get(name);
    return value === null ? null : Number(value);
  };
  return {
    exportId: headers.get("X-Blueprint-Export-Id"),
    skippedRules: num("X-Blueprint-Export-Skipped-Rules"),
    droppedReferences: num("X-Blueprint-Export-Dropped-References"),
    knownDifferences: num("X-Blueprint-Export-Known-Differences"),
    addedRules: num("X-Blueprint-Export-Added-Rules")
  };
}

async function failure(step, response) {
  const text = await response.text().catch(() => "");
  return new Error(`${step} failed: HTTP ${response.status}${text ? ` - ${text.slice(0, 300)}` : ""}`);
}

async function exportBlueprint(token, isolationId, applicationId, branchId) {
  const url = exportUrl(isolationId, applicationId, branchId);
  log("Export request:", { method: "GET", url, isolationId, applicationId, branchId, token: maskToken(token) });

  const response = await fetch(url, {
    method: "GET",
    headers: {
      ...LAUNCHPAD_HEADERS,
      Accept: "application/octet-stream",
      Authorization: `Bearer ${token}`
    }
  });

  log("Export response:", response.status, Object.fromEntries(response.headers));
  if (!response.ok) {
    throw await failure("Export", response);
  }

  const exported = {
    file: await response.blob(),
    filename: filenameFrom(response, `${applicationId}-${branchId}.blueprint`),
    stats: exportStats(response.headers)
  };
  log("Export file:", exported.filename, `${exported.file.size} bytes`, exported.stats);
  return exported;
}

// ---- Mock lab API -----------------------------------------------------------

async function mockPostBlueprint(file, filename) {
  const importId = crypto.randomUUID();
  const appName = filename.replace(/\.blueprint$/i, "");
  await chrome.storage.session.set({ [`import:${importId}`]: { startedAt: Date.now(), appName } });
  return { importId, status: "ACCEPTED", message: `Received ${filename} (${file.size} bytes)` };
}

async function mockGetBlueprintStatus(importId) {
  const key = `import:${importId}`;
  const { [key]: job } = await chrome.storage.session.get(key);
  if (!job) {
    return { importId, status: "FAILED", percent: 0, message: "Unknown import ID" };
  }

  const percent = Math.min(100, Math.floor(((Date.now() - job.startedAt) / MOCK_IMPORT_DURATION_MS) * 100));
  if (percent >= 100) {
    const slug = job.appName.replace(/[^A-Za-z0-9]+/g, "");
    return {
      importId,
      status: "COMPLETED",
      percent: 100,
      message: "Application imported successfully",
      applicationUrl: `https://lab-infinity.example.com/prweb/app/${slug}`
    };
  }

  const stage = MOCK_STAGES.find((s) => percent <= s.upTo) ?? MOCK_STAGES[MOCK_STAGES.length - 1];
  return { importId, status: "IN_PROGRESS", percent, message: stage.message };
}

// ---- Lab API (real calls are used when MOCK_LAB_API is false) ----------------

async function postBlueprint(token, exported) {
  log("POST /blueprint:", { filename: exported.filename, bytes: exported.file.size, mock: MOCK_LAB_API });
  if (MOCK_LAB_API) {
    return mockPostBlueprint(exported.file, exported.filename);
  }

  const response = await fetch(`${LAB_BASE_URL}/blueprint`, {
    method: "POST",
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename="${exported.filename}"`,
      Authorization: `Bearer ${token}`
    },
    body: exported.file
  });
  if (!response.ok) {
    throw await failure("Import", response);
  }
  return response.json();
}

async function getBlueprintStatus(importId) {
  if (MOCK_LAB_API) {
    return mockGetBlueprintStatus(importId);
  }

  const { token } = await getAuth();
  const response = await fetch(`${LAB_BASE_URL}/blueprint/${encodeURIComponent(importId)}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!response.ok) {
    throw await failure("Import status", response);
  }
  return response.json();
}

// ---- Message handlers --------------------------------------------------------

async function startDeploy({ applicationId, branchId }) {
  const { token, isolationId } = await getAuth();
  const exported = await exportBlueprint(token, isolationId, applicationId, branchId);
  const accepted = await postBlueprint(token, exported);
  log("POST /blueprint response:", accepted);
  return { filename: exported.filename, bytes: exported.file.size, stats: exported.stats, importId: accepted.importId };
}

const HANDLERS = {
  DEPLOY_START: startDeploy,
  DEPLOY_STATUS: async ({ importId }) => {
    const status = await getBlueprintStatus(importId);
    log("GET /blueprint status:", status);
    return status;
  }
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const handler = HANDLERS[message?.type];
  if (!handler) {
    return;
  }

  handler(message)
    .then((data) => sendResponse({ ok: true, data }))
    .catch((error) => {
      console.error("[Deploy To Prod]", error);
      sendResponse({ ok: false, error: error.message });
    });

  return true;
});
