// Plays the recorded WebM in Chromium and saves a few frames, to verify the recording really contains the app.
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const dir = path.resolve('videos/final-demo');
const frames = path.join(dir, 'frames');
fs.mkdirSync(frames, { recursive: true });
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const html = path.join(dir, '_player.html');
fs.writeFileSync(html, '<body style="margin:0;background:#000"><video id="v" src="ClientSphere_Project_Demo.webm" muted style="width:1280px;height:720px"></video></body>');
await p.goto(pathToFileURL(html).href);
await p.waitForFunction(() => document.getElementById('v').readyState >= 1);
const dur = await p.evaluate(() => document.getElementById('v').duration);
console.log('duration reported by browser:', dur);
for (const t of [15, 60, 100, 140, 175, 200, 225]) {
  await p.evaluate(async (t) => { const v = document.getElementById('v'); v.currentTime = Math.min(t, v.duration - 1); await new Promise((r) => (v.onseeked = r)); }, t);
  await p.waitForTimeout(300);
  await p.screenshot({ path: path.join(frames, `t${t}.png`) });
}
await b.close();
fs.rmSync(html);
