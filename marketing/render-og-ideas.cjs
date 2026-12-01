// Renders og-ideas.html to website/public/brand/og-ideas.jpg (1200×630, link-preview image for /ideas).
// Usage: node marketing/render-og-ideas.cjs   (needs Playwright + Chromium)
const { chromium } = require("playwright");
const path = require("path");

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await page.goto("file://" + path.join(__dirname, "og-ideas.html"), { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  const out = path.join(__dirname, "..", "website", "public", "brand", "og-ideas.jpg");
  await page.screenshot({ path: out, type: "jpeg", quality: 86 });
  await browser.close();
  console.log("wrote", out);
})();
