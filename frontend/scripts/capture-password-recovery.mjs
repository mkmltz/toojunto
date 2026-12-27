// Run after the application build. Uses Edge and synthetic API responses.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const visibility = process.argv.includes("--visibility");
const task = visibility ? "task-066-fe-02" : "task-066-fe-01";
const output = fileURLToPath(new URL(`../../artifacts/${task}/`, import.meta.url));
const types = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript",
  ".css": "text/css", ".svg": "image/svg+xml",
};
const syntheticToken = "t".repeat(43);
const server = createServer(async (request, response) => {
  try {
    const path = new URL(request.url, "http://localhost").pathname;
    if (request.method === "POST" && path === "/api/auth/password-recovery") {
      response.writeHead(202, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ message: "Solicitação aceita." }));
      return;
    }
    if (request.method === "POST" && path === "/api/auth/password-reset") {
      let body = "";
      for await (const part of request) body += part;
      const data = JSON.parse(body);
      response.writeHead(data.token === syntheticToken && data.new_password?.length >= 8 ? 204 : 400);
      response.end();
      return;
    }
    const file = resolve(dist, extname(path) ? `.${path}` : "index.html");
    if (!file.startsWith(resolve(dist) + sep)) { response.writeHead(404).end(); return; }
    const contents = await readFile(file);
    response.writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream" });
    response.end(contents);
  } catch {
    response.writeHead(404).end();
  }
});

await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
const origin = `http://127.0.0.1:${server.address().port}`;
const profile = await mkdtemp(join(tmpdir(), "toojunto-fe066-"));
const browser = spawn(process.env.EDGE_PATH || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", [
  "--headless=new", "--disable-gpu", "--no-first-run", "--disable-background-networking",
  "--remote-debugging-pipe", `--user-data-dir=${profile}`, "about:blank",
], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"], windowsHide: true });

const pending = new Map();
let nextId = 0;
let buffer = "";
browser.stdio[4].setEncoding("utf8").on("data", (chunk) => {
  buffer += chunk;
  const frames = buffer.split("\0");
  buffer = frames.pop();
  for (const frame of frames) {
    if (!frame) continue;
    const reply = JSON.parse(frame);
    pending.get(reply.id)?.(reply);
  }
});
browser.on("error", () => {
  for (const finish of pending.values()) finish({ error: true });
});

function send(method, params = {}, sessionId) {
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Timeout em ${method}`));
    }, 10000);
    pending.set(id, (reply) => {
      clearTimeout(timeout);
      pending.delete(id);
      if (reply.error) reject(new Error(`Falha em ${method}`));
      else resolve(reply.result);
    });
    browser.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + "\0");
  });
}

try {
  await mkdir(output, { recursive: true });
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const command = (method, params) => send(method, params, sessionId);
  const evaluate = async (expression) => {
    const result = await command("Runtime.evaluate", { expression, returnByValue: true });
    if (result.exceptionDetails) throw new Error("Falha ao verificar o DOM");
    return result.result.value;
  };
  async function waitFor(expression) {
    for (let attempt = 0; attempt < 80; attempt++) {
      if (await evaluate(expression)) return;
      await delay(50);
    }
    throw new Error("Estado visual esperado não apareceu");
  }
  const heading = (text) => waitFor(`document.querySelector('h1')?.textContent === ${JSON.stringify(text)}`);
  const navigate = (path) => command("Page.navigate", { url: origin + path });
  async function viewport(width) {
    const mobile = width <= 430;
    await command("Emulation.setDeviceMetricsOverride", {
      width, height: mobile ? 740 : 900, screenWidth: width, screenHeight: mobile ? 740 : 900,
      deviceScaleFactor: 1, mobile,
    });
    await command("Emulation.setTouchEmulationEnabled", { enabled: mobile });
  }
  async function capture(name) {
    await delay(100);
    const { data } = await command("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    await writeFile(join(output, `${name}.png`), Buffer.from(data, "base64"));
  }
  const fill = (id, value) => evaluate(`(() => {
    const input = document.getElementById(${JSON.stringify(id)});
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event('input', {bubbles: true}));
  })()`);
  const submit = () => evaluate("document.querySelector('form').requestSubmit()");

  if (visibility) {
    const screens = [
      ["/login", "Bem-vindo ao toojunto", "login"],
      ["/cadastro", "Criar sua conta", "cadastro"],
      [`/reset-password#token=${syntheticToken}`, "Crie sua nova senha", "redefinicao"],
    ];
    for (const width of [320, 1440]) {
      await viewport(width);
      for (const [path, title, name] of screens) {
        await navigate(path);
        await heading(title);
        const fields = await evaluate(`[...document.querySelectorAll('.password-field')].map((wrapper) => {
          const input = wrapper.querySelector('input');
          const button = wrapper.querySelector('button');
          const box = input.getBoundingClientRect();
          const touch = button.getBoundingClientRect();
          return { id: input.id, inside: touch.left >= box.left && touch.right <= box.right
            && touch.top >= box.top && touch.bottom <= box.bottom, width: touch.width,
            height: touch.height, padding: parseFloat(getComputedStyle(input).paddingInlineEnd) };
        })`);
        assert.equal(fields.length, name === "login" ? 1 : 2);
        assert.equal(await evaluate("document.documentElement.scrollWidth > innerWidth"), false);
        for (const field of fields) {
          assert.ok(field.inside && field.width >= 44 && field.height >= 44 && field.padding > field.width);
        }
        const id = fields[0].id;
        await fill(id, "exemplo-ficticio");
        await capture(`${name}-oculta-${width}`);
        await evaluate(`document.getElementById('${id}').focus()`);
        await command("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
        await command("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
        assert.equal(await evaluate("document.activeElement.getAttribute('aria-controls')"), id);
        await command("Input.dispatchKeyEvent", { type: "keyDown", key: " ", code: "Space", text: " ", windowsVirtualKeyCode: 32 });
        await command("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
        await waitFor(`document.getElementById('${id}').type === 'text'`);
        assert.equal(await evaluate("document.activeElement.getAttribute('aria-label')"), "Ocultar senha");
        if (fields[1]) assert.equal(await evaluate(`document.getElementById('${fields[1].id}').type`), "password");
        await capture(`${name}-visivel-${width}`);
      }
    }
    console.log("12 capturas, 6 combinações de tela e largura e alternância por Tab e Espaço verificadas.");
  } else {
  await viewport(390);
  await navigate("/login");
  await heading("Bem-vindo ao toojunto");
  await capture("01-login");
  await evaluate(`document.querySelector('a[href="/forgot-password"]').click()`);
  await heading("Esqueceu sua senha?");
  await capture("02-solicitacao");
  await fill("recovery-email", "pessoa@example.com");
  await submit();
  await heading("Confira seu e-mail");
  await capture("03-confirmacao");

  await navigate(`/reset-password#token=${syntheticToken}`);
  await heading("Crie sua nova senha");
  assert.equal(await evaluate("location.hash"), "");
  await capture("04-redefinicao");
  await fill("new-password", "senha-sintetica");
  await fill("confirm-password", "divergente");
  await submit();
  await waitFor("document.querySelector('[role=alert]')?.textContent.includes('iguais')");
  await fill("new-password", "");
  await fill("confirm-password", "");
  await capture("05-senhas-divergentes");
  await fill("new-password", "senha-sintetica");
  await fill("confirm-password", "senha-sintetica");
  await submit();
  await heading("Senha alterada com sucesso!");
  await capture("07-sucesso");
  await navigate("/reset-password");
  await heading("Link inválido ou expirado");
  await capture("06-link-invalido");

  const checks = [];
  for (const width of [320, 360, 390, 430, 768, 1280, 1440]) {
    await viewport(width);
    await navigate("/forgot-password");
    await heading("Esqueceu sua senha?");
    const measurement = await evaluate(`({
      width: innerWidth,
      overflow: document.documentElement.scrollWidth > innerWidth,
      focus: document.activeElement.tagName,
      associatedLabel: !!document.querySelector('#recovery-email').labels.length,
      targetHeight: document.querySelector('button[type=submit], form .btn-primary').getBoundingClientRect().height
    })`);
    assert.equal(measurement.width, width);
    assert.equal(measurement.overflow, false);
    assert.equal(measurement.focus, "H1");
    assert.equal(measurement.associatedLabel, true);
    assert.ok(measurement.targetHeight >= 44);
    await command("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    await command("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    assert.equal(await evaluate("document.activeElement.id"), "recovery-email");
    checks.push(measurement);
    if (width === 320) await capture("08-mobile-320");
    if (width === 1440) await capture("09-desktop-1440");
    await navigate(`/reset-password#token=${syntheticToken}`);
    await heading("Crie sua nova senha");
    assert.equal(await evaluate("location.hash"), "");
    assert.equal(await evaluate("document.documentElement.scrollWidth > innerWidth"), false);
    assert.equal(await evaluate(`[...document.querySelectorAll('form input')].every(
      input => input.labels.length === 1 && input.autocomplete === 'new-password'
    )`), true);
    measurement.resetWithoutHorizontalScroll = true;
  }
  await writeFile(join(output, "responsividade.json"), JSON.stringify(checks, null, 2));
  console.log("9 capturas e 7 larguras verificadas com API simulada.");
  }
} finally {
  await send("Browser.close").catch(() => browser.kill());
  server.close();
  await delay(500);
  await rm(profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
}
