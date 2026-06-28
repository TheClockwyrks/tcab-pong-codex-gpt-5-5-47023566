import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";

const root = resolve("dist");
const proof = resolve("proof");
if (!existsSync(root)) throw new Error("Build output missing. Run npm run build first.");
mkdirSync(proof, { recursive: true });

const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
};

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = url.pathname === "/" ? "/index.html" : url.pathname;
    const file = join(root, decodeURIComponent(pathname));
    const body = await readFile(file);
    res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end("Not found");
  }
});

await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
const { port } = server.address();
const url = `http://127.0.0.1:${port}/`;
const browser = await chromium.launch({ args: ["--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const consoleErrors = [];
page.on("console", (msg) => {
  if (msg.type() === "error") consoleErrors.push(msg.text());
});
page.on("pageerror", (err) => consoleErrors.push(err.message));

try {
  await page.goto(url, { waitUntil: "networkidle" });
  await page.screenshot({ path: join(proof, "title.png") });

  await page.evaluate(() => window.__CAROM_DEBUG__.rally());
  await page.waitForTimeout(120);
  await page.screenshot({ path: join(proof, "gameplay.png") });

  const dataUrl = await page.evaluate(async () => {
    const canvas = document.querySelector("canvas");
    const stream = canvas.captureStream(60);
    const recorder = new MediaRecorder(stream, { mimeType: "video/mp4" });
    const chunks = [];
    recorder.ondataavailable = (event) => {
      if (event.data.size) chunks.push(event.data);
    };
    recorder.start(100);
    window.__CAROM_DEBUG__.rally();
    await new Promise((resolve) => setTimeout(resolve, 4200));
    await new Promise((resolve) => {
      recorder.onstop = resolve;
      recorder.stop();
    });
    const blob = new Blob(chunks, { type: "video/mp4" });
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result);
      reader.readAsDataURL(blob);
    });
  });
  writeFileSync(join(proof, "rally.mp4"), Buffer.from(dataUrl.split(",")[1], "base64"));

  await page.evaluate(() => window.__CAROM_DEBUG__.over(11, 7));
  await page.waitForTimeout(100);
  await page.screenshot({ path: join(proof, "game-over.png") });

  if (consoleErrors.length) {
    throw new Error(`Console errors:\n${consoleErrors.join("\n")}`);
  }
} finally {
  await browser.close();
  await new Promise((resolveClose) => server.close(resolveClose));
}
