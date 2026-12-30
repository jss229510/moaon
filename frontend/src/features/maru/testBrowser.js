import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export const chrome = process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
async function connect(url) {
  const socket = new WebSocket(url);
  await new Promise((done, reject) => { socket.onopen = done; socket.onerror = reject; });
  let next = 0;
  const pending = new Map();
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    const listener = pending.get(message.id);
    if (!listener) return;
    pending.delete(message.id);
    if (message.error) listener.reject(new Error(JSON.stringify(message.error)));
    else listener.resolve(message.result);
  };
  socket.onclose = () => { for (const item of pending.values()) item.reject(new Error("CDP closed")); pending.clear(); };
  return {
    call(method, params = {}) {
      return new Promise((resolve, reject) => { const id = ++next; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
    },
    close: () => socket.close(),
  };
}

export async function withBrowser(bundle, run, css = "") {
  const temp = await mkdtemp(join(tmpdir(), "maru-coordinator-browser-"));
  let browser, cdp;
  try {
    browser = spawn(chrome, ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
      "--disable-background-networking", "--disable-component-update", "--disable-sync", "--no-proxy-server",
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost", "--remote-debugging-port=0",
      "--user-data-dir=" + temp, "about:blank"], { windowsHide: true, stdio: "ignore" });
    const activePort = join(temp, "DevToolsActivePort");
    const startup = Date.now();
    while (!existsSync(activePort)) {
      if (Date.now() - startup > 15000 || browser.exitCode != null) throw new Error("Isolated headless Chrome did not start");
      await delay(50);
    }
    const port = (await readFile(activePort, "utf8")).split("\n")[0];
    const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    cdp = await connect(tabs.find(tab => tab.type === "page").webSocketDebuggerUrl);
    await cdp.call("Page.enable");
    await cdp.call("Network.enable");
    await cdp.call("Network.setBlockedURLs", { urls: ["http://*", "https://*"] });
    const frame = (await cdp.call("Page.getFrameTree")).frameTree.frame.id;
    const js = bundle.outputFiles[0].text.replaceAll("</script", "<\\/script");
    await cdp.call("Page.setDocumentContent", { frameId: frame, html: `<html lang="ko"><head><style>${css}</style></head><body><div id="root"></div><script>addEventListener('error',e=>document.body.append(document.createTextNode(e.message)))</script><script>${js}</script></body></html>` });
    const evaluate = async expression => {
      const result = await cdp.call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.text + ": " + result.exceptionDetails.exception?.description);
      return result.result.value;
    };
    const wait = async expression => {
      const start = Date.now();
      while (!await evaluate("Boolean(" + expression + ")")) {
        if (Date.now() - start > 7000) throw new Error("UI wait failed: " + expression + "\n" + await evaluate("document.body.innerText"));
        await delay(30);
      }
    };
    const click = async text => {
      await wait(`Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()===${JSON.stringify(text)}&&!b.disabled)`);
      await evaluate(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(text)}&&!b.disabled).click()`);
    };
    return await run({evaluate, wait, click, cdp});
  } finally {
    if (cdp) {
      await cdp.call("Browser.close").catch(() => {});
      cdp.close();
    }
    browser?.kill();
    // Only remove this test's newly created temporary profile.
    if (dirname(resolve(temp)) === resolve(tmpdir()) && basename(temp).startsWith("maru-coordinator-browser-")) {
      await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
    }
  }
}
