const BUTTON_ID = "local-authoring-deploy";
const MODAL_HOST_ID = "local-authoring-deploy-modal";
const LABEL = "Deploy To Prod";
const POLL_INTERVAL_MS = 3000;
const BLUE = "#2f6be0";

function styleButton(button, previewButton) {
  Object.assign(button.style, {
    marginLeft: "8px",
    padding: "0 16px",
    height: `${previewButton.offsetHeight || 36}px`,
    border: "none",
    borderRadius: "6px",
    background: BLUE,
    color: "#ffffff",
    font: "inherit",
    fontSize: getComputedStyle(previewButton).fontSize,
    whiteSpace: "nowrap",
    cursor: "pointer",
    transition: "background 0.15s"
  });
  button.addEventListener("mouseenter", () => { if (!button.disabled) button.style.background = "#2457c4"; });
  button.addEventListener("mouseleave", () => { button.style.background = button.disabled ? "#8aa9e8" : BLUE; });
}

function setBusy(button, busy) {
  button.disabled = busy;
  button.textContent = busy ? "Deploying\u2026" : LABEL;
  button.style.background = busy ? "#8aa9e8" : BLUE;
  button.style.cursor = busy ? "progress" : "pointer";
}

const MODAL_CSS = `
  .backdrop { position: fixed; inset: 0; background: rgba(15, 23, 42, 0.45); display: flex;
    align-items: center; justify-content: center; z-index: 2147483647;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  .modal { width: 480px; max-width: calc(100vw - 32px); background: #fff; border-radius: 10px;
    box-shadow: 0 20px 50px rgba(0, 0, 0, 0.3); padding: 24px; color: #1f2937; }
  .header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; }
  h2 { margin: 0; font-size: 18px; font-weight: 600; }
  .close { border: none; background: none; font-size: 22px; cursor: pointer; color: #6b7280; line-height: 1; }
  .close:hover { color: #111827; }
  ol { list-style: none; padding: 0; margin: 0 0 20px; }
  li { display: flex; align-items: center; gap: 10px; padding: 6px 0; font-size: 14px; color: #6b7280; }
  li .icon { width: 20px; height: 20px; border-radius: 50%; border: 2px solid #d1d5db; flex: none;
    display: flex; align-items: center; justify-content: center; font-size: 12px; box-sizing: border-box; }
  li.active { color: #1f2937; font-weight: 500; }
  li.active .icon { border-color: ${BLUE}; border-top-color: transparent; animation: spin 0.8s linear infinite; }
  li.done { color: #1f2937; }
  li.done .icon { background: #16a34a; border-color: #16a34a; color: #fff; }
  li.done .icon::after { content: "\\2713"; }
  li.error { color: #b91c1c; }
  li.error .icon { background: #dc2626; border-color: #dc2626; color: #fff; }
  li.error .icon::after { content: "!"; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .bar { height: 10px; background: #e5e7eb; border-radius: 999px; overflow: hidden; }
  .fill { height: 100%; width: 0; background: ${BLUE}; border-radius: 999px; transition: width 0.6s ease; }
  .fill.success { background: #16a34a; }
  .fill.error { background: #dc2626; }
  .progress-row { display: flex; justify-content: space-between; font-size: 13px; margin-top: 8px; color: #4b5563; }
  .percent { font-weight: 600; color: #1f2937; }
  .details { margin-top: 12px; font-size: 12px; color: #6b7280; }
  .result { margin-top: 18px; padding: 12px 14px; border-radius: 8px; font-size: 14px; display: none; }
  .result.success { display: block; background: #f0fdf4; border: 1px solid #bbf7d0; color: #166534; }
  .result.error { display: block; background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; white-space: pre-wrap; }
  .result a { color: ${BLUE}; word-break: break-all; }
  .footer { display: flex; justify-content: flex-end; margin-top: 20px; }
  .footer button { border: none; border-radius: 6px; padding: 8px 18px; font-size: 14px; cursor: pointer;
    background: ${BLUE}; color: #fff; }
  .footer button:hover { background: #2457c4; }
`;

const STEPS = [
  { id: "export", label: "Exporting application from Launchpad" },
  { id: "import", label: "Sending blueprint to the lab Infinity system" },
  { id: "status", label: "Importing application into Infinity" }
];

function createModal({ onClose }) {
  document.getElementById(MODAL_HOST_ID)?.remove();

  const host = document.createElement("div");
  host.id = MODAL_HOST_ID;
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `
    <style>${MODAL_CSS}</style>
    <div class="backdrop">
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="title">
        <div class="header">
          <h2 id="title">Deploy To Prod</h2>
          <button class="close" aria-label="Close">&times;</button>
        </div>
        <ol>${STEPS.map((s) => `<li data-step="${s.id}"><span class="icon"></span>${s.label}</li>`).join("")}</ol>
        <div class="bar"><div class="fill"></div></div>
        <div class="progress-row"><span class="message">Starting&hellip;</span><span class="percent">0%</span></div>
        <div class="details"></div>
        <div class="result"></div>
        <div class="footer"><button class="done-btn">Close</button></div>
      </div>
    </div>`;
  document.body.appendChild(host);

  const $ = (selector) => root.querySelector(selector);
  const close = () => { host.remove(); onClose(); };
  $(".close").addEventListener("click", close);
  $(".done-btn").addEventListener("click", close);

  return {
    isOpen: () => host.isConnected,
    step(id, state) {
      const li = root.querySelector(`li[data-step="${id}"]`);
      li.className = state;
    },
    progress(percent, message) {
      $(".fill").style.width = `${percent}%`;
      $(".percent").textContent = `${percent}%`;
      if (message) $(".message").textContent = message;
    },
    details(text) {
      $(".details").textContent = text;
    },
    success(url) {
      $(".fill").classList.add("success");
      $(".message").textContent = "Completed";
      const result = $(".result");
      result.className = "result success";
      result.innerHTML = `<strong>Deployed successfully.</strong><br>Application URL: <a target="_blank" rel="noopener"></a>`;
      const link = result.querySelector("a");
      link.href = url;
      link.textContent = url;
    },
    error(message) {
      root.querySelector("li.active")?.setAttribute("class", "error");
      $(".fill").classList.add("error");
      $(".message").textContent = "Failed";
      const result = $(".result");
      result.className = "result error";
      result.textContent = message;
    }
  };
}

async function send(message) {
  const result = await chrome.runtime.sendMessage(message);
  if (!result?.ok) {
    throw new Error(result?.error || "The request failed.");
  }
  return result.data;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function runDeploy(button, applicationId, branchId) {
  setBusy(button, true);
  const modal = createModal({ onClose: () => setBusy(button, false) });

  try {
    modal.step("export", "active");
    modal.progress(0, "Exporting application\u2026");
    const started = await send({ type: "DEPLOY_START", applicationId, branchId });

    modal.step("export", "done");
    modal.step("import", "done");
    modal.step("status", "active");
    modal.details(
      `${started.filename} (${(started.bytes / 1024).toFixed(1)} KB) \u00b7 Import ID ${started.importId}`
    );

    while (modal.isOpen()) {
      const status = await send({ type: "DEPLOY_STATUS", importId: started.importId });
      modal.progress(status.percent, status.message);

      if (status.status === "COMPLETED") {
        modal.step("status", "done");
        modal.success(status.applicationUrl);
        return;
      }
      if (status.status === "FAILED") {
        throw new Error(status.message || "The import failed.");
      }
      await sleep(POLL_INTERVAL_MS);
    }
  } catch (error) {
    if (modal.isOpen()) {
      modal.error(error.message || "Could not contact the local authoring service.");
    }
  }
}

function addDeployButton() {
  const controls = [...document.querySelectorAll('button, [role="button"]')];
  const previewButton = controls.find((element) =>
    element.innerText?.trim().includes("Preview As")
  );

  if (!previewButton || document.getElementById(BUTTON_ID)) {
    return;
  }

  const button = document.createElement("button");
  button.id = BUTTON_ID;
  button.type = "button";
  button.textContent = LABEL;
  styleButton(button, previewButton);

  button.addEventListener("click", () => {
    const params = new URLSearchParams(window.location.search);
    const applicationId = params.get("application-id");
    const branchId = params.get("branch-id");

    if (!applicationId || !branchId) {
      alert("Could not find the application or branch in the page URL.");
      return;
    }

    runDeploy(button, applicationId, branchId);
  });

  previewButton.insertAdjacentElement("afterend", button);
}

addDeployButton();

// Launchpad may redraw its toolbar, so check again when the page changes.
new MutationObserver(addDeployButton).observe(document.documentElement, {
  childList: true,
  subtree: true
});
