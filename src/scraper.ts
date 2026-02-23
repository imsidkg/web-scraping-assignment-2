import * as fs from "fs";
import * as path from "path";
import pLimit from "p-limit";
import {
  createBrowser,
  createContext,
  applyStealthScripts,
  sleep,
  simulateHumanBehavior,
  writeToCSV,
  simulateTypingUrl,
  isBlocked,
  tryAutoSolvePerimeterX,
  humanMouseMove,
  logError,
} from "./utils";

export interface SkuInput {
  Type: "Amazon" | "Walmart";
  SKU: string;
}

export async function runSingleAmazonExtraction(browser: any, testSku: string) {
  console.log(`Starting Amazon extraction for SKU: ${testSku}...`);
  let context: any;
  let page: any;

  try {
    context = await createContext(browser);
    page = await context.newPage();
    await applyStealthScripts(page);

    console.log(`Navigating to https://www.amazon.com/ via Google Referrer...`);
    await page.goto(`https://www.amazon.com/`, {
      waitUntil: "domcontentloaded",
      timeout: 30000,
      referer: "https://www.google.com/",
    });

    // Check for a CAPTCHA "Continue" button as requested by user
    const continueButton = await page.$(
      'button:has-text("continue"), a:has-text("continue"), input[type="submit"][value*="continue" i], [role="button"]:has-text("continue")',
    );
    if (continueButton) {
      console.log("Found a CAPTCHA 'Continue' button. Clicking to bypass...");
      try {
        await continueButton.click({ timeout: 5000, force: true });
      } catch (e) {
        await page
          .evaluate((el: HTMLElement) => el.click(), continueButton)
          .catch(() => null);
      }
      await sleep(2000); // Give it a moment to load the real page
    }

    console.log(`Searching for SKU: ${testSku}...`);
    const searchBox = await page
      .waitForSelector(
        "#twotabsearchtextbox, #nav-bb-search, #nav-search-keywords, input[name='field-keywords'], input[name='k']",
        {
          timeout: 10000,
        },
      )
      .catch(() => null);

    if (!searchBox) {
      logError(testSku, "Amazon", "Could not find search box on Amazon page");
      throw new Error(`Could not find search box on Amazon for SKU ${testSku}`);
    }

    // Click the search box first to focus it
    await searchBox.click();
    await sleep(300);

    // Type with human-like delays so Amazon's JS event handlers fire
    await page.keyboard.type(testSku, { delay: 80 + Math.random() * 80 });
    await sleep(500);

    // Submit via keyboard Enter
    console.log(`Submitting search...`);
    await Promise.all([
      page
        .waitForNavigation({ waitUntil: "domcontentloaded", timeout: 20000 })
        .catch(() => null),
      page.keyboard.press("Enter"),
    ]);

    // Verify the search actually submitted by checking the URL
    const currentUrl = page.url();
    console.log(`Current URL after search: ${currentUrl}`);

    console.log(`Waiting for search results...`);
    // Try multiple selectors for the first product link
    const firstResult = await page
      .waitForSelector(
        '.s-main-slot [data-component-type="s-search-result"] h2 a, .s-result-item h2 a, [data-asin] h2 a, .s-search-results a.a-link-normal[href*="/dp/"]',
        { timeout: 15000 },
      )
      .catch(() => null);

    if (!firstResult) {
      logError(
        testSku,
        "Amazon",
        `No search results found. Page title: ${await page.title()}`,
      );
      throw new Error(`Could not find search results for SKU ${testSku}`);
    }

    console.log(`Clicking on the first search result...`);
    await Promise.all([
      page
        .waitForNavigation({ waitUntil: "domcontentloaded", timeout: 20000 })
        .catch(() => null),
      firstResult
        .click({ force: true, timeout: 5000 })
        .catch(() =>
          page
            .evaluate((el: HTMLElement) => el.click(), firstResult)
            .catch(() => null),
        ),
    ]);

    await sleep(1500 + Math.random() * 2000);
    console.log("Simulating human behavior...");
    await simulateHumanBehavior(page);

    // Wait for key element
    await page
      .waitForSelector("#productTitle", { timeout: 10000 })
      .catch(() => null);

    // Extract with fallbacks
    const title = await page
      .$eval("#productTitle", (el: Element) => el.textContent?.trim() || null)
      .catch(() => null);

    const price = await page
      .$eval(
        ".a-price .a-offscreen, #priceblock_ourprice, #priceblock_dealprice",
        (el: Element) => el.textContent?.trim() || null,
      )
      .catch(() => null);

    const description = await page
      .$eval(
        "#productDescription p, #feature-bullets .a-list-item",
        (el: Element) => el.textContent?.trim() || null,
      )
      .catch(() => null);

    const reviews = await page
      .$eval(
        "#acrCustomerReviewText",
        (el: Element) => el.textContent?.trim() || null,
      )
      .catch(() => null);

    const rating = await page
      .$eval(
        'span[data-hook="rating-out-of-text"], .a-icon-alt',
        (el: Element) => el.textContent?.trim() || null,
      )
      .catch(() => null);

    console.log(`\n[Amazon] Scraped complete for SKU ${testSku}`);
    const productData = {
      sku: testSku,
      source: "Amazon",
      title,
      price,
      description,
      reviews,
      rating,
    };

    console.log(JSON.stringify(productData, null, 2));
    return productData;
  } catch (error: any) {
    const msg = error?.message || String(error);
    logError(testSku, "Amazon", msg);
    console.error(`Error scraping Amazon SKU ${testSku}:`, error);
    return null;
  } finally {
    console.log("Closing Amazon page to ensure isolation...");
    if (page) {
      await page.close().catch(() => null);
    }
  }
}

export async function runSingleWalmartExtraction(
  browser: any,
  testSku: string,
  needsWarmup: boolean = false,
) {
  console.log(`\n--- Starting Walmart extraction for SKU: ${testSku} ---`);
  let context: any;

  try {
    context = await createContext(browser);

    // ===== PHASE 1: Warm-up browsing with natural mouse movement =====
    if (needsWarmup) {
      const warmupSites = [
        { url: "https://youtube.com", name: "YouTube" },
        { url: "https://wikipedia.org", name: "Wikipedia" },
        { url: "https://amazon.com", name: "Amazon" },
      ];

      for (const site of warmupSites) {
        console.log(`  [Warm-up] Opening new tab for ${site.name}...`);
        const tab = await context.newPage();

        await tab
          .goto(site.url, { waitUntil: "domcontentloaded", timeout: 20000 })
          .catch(() => null);
        await sleep(1000 + Math.random() * 2000);

        const vp = tab.viewportSize() || { width: 1920, height: 1080 };

        // Random Bézier mouse movements + scrolls
        const rounds = 1 + Math.floor(Math.random() * 5);
        for (let s = 0; s < rounds; s++) {
          await humanMouseMove(
            tab,
            100 + Math.random() * (vp.width - 200),
            100 + Math.random() * (vp.height - 200),
          );
          await sleep(300 + Math.random() * 700);

          await tab.evaluate(() => {
            window.scrollBy({
              top: 200 + Math.random() * 400,
              behavior: "smooth",
            });
          });
          await sleep(1000 + Math.random() * 4000);

          await humanMouseMove(
            tab,
            100 + Math.random() * (vp.width - 200),
            50 + Math.random() * (vp.height - 100),
          );
          await sleep(200 + Math.random() * 500);
        }
        console.log(`  [Warm-up] Done with ${site.name} (${rounds} rounds)`);
      }
    }

    // ===== PHASE 2: Navigate to Walmart in a new tab =====
    console.log(`  [Walmart] Opening new tab for walmart.com...`);
    const page = await context.newPage();
    await page.goto("https://walmart.com", {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    });
    await sleep(2000 + Math.random() * 3000);

    // Check if blocked — try to auto-solve if PerimeterX CAPTCHA
    const blockCheck = await isBlocked(page);
    if (blockCheck.blocked) {
      console.warn(`  [Walmart] BLOCKED: ${blockCheck.reason}`);
      const solved = await tryAutoSolvePerimeterX(page);
      if (!solved) {
        logError(
          testSku,
          "Walmart",
          "Could not bypass PerimeterX CAPTCHA on homepage",
        );
        return null;
      }
      await sleep(1000);
    }

    // Scrolls on Walmart homepage
    await simulateHumanBehavior(page);

    // ===== PHASE 3: Search for SKU =====
    console.log(`  [Walmart] Searching for SKU: ${testSku}...`);

    const searchSelectors = [
      'input[type="search"]',
      'input[name="q"]',
      'input[aria-label="Search"]',
      "#headerSearchInput",
      '[data-testid="headerSearchInput"]',
    ];

    let searchBox = null;
    for (const sel of searchSelectors) {
      searchBox = await page.$(sel);
      if (searchBox) break;
    }

    if (!searchBox) {
      console.error(
        "  [Walmart] Could not find search box, trying direct URL...",
      );
      return await extractFromDirectUrl(page, testSku);
    }

    await searchBox.click();
    await sleep(500 + Math.random() * 500);

    // Jittery typing
    for (const char of testSku) {
      await searchBox.type(char, { delay: 0 });
      const isHesitation = Math.random() > 0.8;
      await sleep(
        isHesitation ? 300 + Math.random() * 500 : 30 + Math.random() * 150,
      );
    }

    await sleep(500 + Math.random() * 1000);
    await page.keyboard.press("Enter");
    console.log(`  [Walmart] Submitted search, waiting for results...`);

    await page.waitForLoadState("domcontentloaded");
    await sleep(2000 + Math.random() * 3000);

    // Check for CAPTCHA again on search results page
    const searchBlockCheck = await isBlocked(page);
    if (searchBlockCheck.blocked) {
      console.warn(
        `  [Walmart] BLOCKED on search results: ${searchBlockCheck.reason}`,
      );
      const solved = await tryAutoSolvePerimeterX(page);
      if (!solved) {
        logError(
          testSku,
          "Walmart",
          "Could not bypass CAPTCHA on search results page",
        );
        return null;
      }
      await sleep(2000);
    }

    // ===== PHASE 4: Click first result =====
    console.log(`  [Walmart] Looking for first product result...`);

    const resultSelectors = [
      'a[href*="/ip/"]',
      '[data-testid="list-view"] a[link-identifier]',
      "[data-item-id] a",
      '[data-testid="product-tile"] a',
    ];

    let firstResult = null;
    for (const sel of resultSelectors) {
      firstResult = await page.$(sel);
      if (firstResult) break;
    }

    if (!firstResult) {
      console.warn("  [Walmart] No results found, trying direct URL...");
      return await extractFromDirectUrl(page, testSku);
    }

    await firstResult.scrollIntoViewIfNeeded().catch(() => null);
    await sleep(500 + Math.random() * 1000);
    await firstResult.click();
    console.log(`  [Walmart] Clicked first result, loading product page...`);

    await page.waitForLoadState("domcontentloaded");
    await sleep(2000 + Math.random() * 3000);

    // Check for CAPTCHA on product page
    const productBlockCheck = await isBlocked(page);
    if (productBlockCheck.blocked) {
      console.warn(
        `  [Walmart] BLOCKED on product page: ${productBlockCheck.reason}`,
      );
      const solved = await tryAutoSolvePerimeterX(page);
      if (!solved) {
        logError(
          testSku,
          "Walmart",
          "Could not bypass CAPTCHA on product page",
        );
        return null;
      }
      await sleep(2000);
    }

    // ===== PHASE 5: Extract product data =====
    return await extractWalmartProductData(page, testSku);
  } catch (error: any) {
    const msg = error?.message || String(error);
    logError(testSku, "Walmart", msg);
    console.error(`  [Walmart] Error for SKU ${testSku}:`, error);
    return null;
  }
}

async function extractFromDirectUrl(page: any, sku: string) {
  console.log(
    `  [Walmart] Fallback: navigating directly to walmart.com/ip/${sku}...`,
  );
  await page
    .goto(`https://www.walmart.com/ip/${sku}`, {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    })
    .catch(() => null);

  await sleep(2000 + Math.random() * 3000);

  const blockCheck = await isBlocked(page);
  if (blockCheck.blocked) {
    logError(sku, "Walmart", `Blocked on direct URL: ${blockCheck.reason}`);
    return null;
  }

  return await extractWalmartProductData(page, sku);
}

async function extractWalmartProductData(page: any, sku: string) {
  console.log(`  [Walmart] Extracting product data...`);

  // Simulate some human behavior on the product page
  await simulateHumanBehavior(page);

  // Scroll to bottom to trigger lazy-loaded reviews and ratings sections
  await page.evaluate(() => {
    window.scrollTo({
      top: document.body.scrollHeight,
      behavior: "smooth",
    });
  });
  await sleep(1500); // Give time for lazy elements to render

  const title = await page
    .$eval(
      'h1[itemprop="name"], h1.prod-ProductTitle, [data-testid="product-title"], h1',
      (el: Element) => el.textContent?.trim() || null,
    )
    .catch(() => null);

  const price = await page
    .$eval(
      '[itemprop="price"], [data-testid="price-wrap"] span, .price-characteristic, span.inline-flex [aria-hidden="true"]',
      (el: Element) => el.textContent?.trim() || null,
    )
    .catch(() => null);

  const description = await page
    .$eval(
      '[data-testid="product-description"] p, .about-desc .about-product-description, .dangerous-html',
      (el: Element) => el.textContent?.trim()?.substring(0, 500) || null,
    )
    .catch(() => null);

  // Try extracting ratings and reviews robustly via text content search
  // since Walmart rotates CSS classes and DOM structures heavily
  const { reviews, rating } = await page
    .evaluate(() => {
      let rCount: string | null = null;
      let rValue: string | null = null;

      // 1. Try explicit datatest-id elements first
      const reviewEl = document.querySelector(
        '[data-testid="product-reviews"]',
      );
      if (reviewEl) rCount = reviewEl.textContent?.trim() || null;

      // 2. Fetch allText prioritizing the "Hero" section of the page near the stars!
      // This prevents the regex from accidentally capturing ratings from "Similar Items" lower on the page.
      // We STRICTLY do not fall back to document.body, because if a product has 0 reviews,
      // falling back to the body will cause it to extract ratings from "Sponsored Products".
      let allText = "";
      const queryContainers = [
        document.querySelector('[data-testid="reviews-and-ratings"]'),
        document.querySelector('[data-testid="product-reviews"]')?.parentElement
          ?.parentElement,
        document.querySelector('[itemprop="aggregateRating"]')?.parentElement,
      ];

      for (const el of queryContainers) {
        if (el && el.textContent) {
          allText += " " + el.textContent;
        }
      }

      // Look for "4.5 out of 5 Stars. 387 reviews" pattern
      const combinedMatch = allText.match(
        /(0\.\d+|[1-5](?:\.\d+)?)\s+out of 5[a-zA-Z\s\.]*(\d+(?:,\d+)?)\s+reviews/i,
      );
      if (combinedMatch) {
        if (!rValue) rValue = combinedMatch[1];
        if (!rCount) rCount = combinedMatch[2].replace(/,/g, "");
      }

      // Handle cases where React/Next.js concatenates them directly e.g. "3874.5 out of 5" -> 387 reviews, 4.5 rating
      const squishedMatch = allText.match(
        /(\d+)(?:reviews)?\s*(0\.\d+|[1-5](?:\.\d+)?)\s+out of 5/i,
      );
      if (squishedMatch && !rCount && !rValue) {
        rCount = squishedMatch[1].replace(/,/g, "");
        rValue = squishedMatch[2];
      }

      // Look for standalone "4.5 out of 5"
      if (!rValue) {
        const ratingMatch = allText.match(
          /(0\.\d+|[1-5](?:\.\d+)?)\s+out of 5/i,
        );
        if (ratingMatch) rValue = ratingMatch[1];
      }

      // Look for standalone "387 reviews"
      if (!rCount) {
        const countMatch = allText.match(/(?:^|[^\d\.])([\d,]+)\s+reviews/i);
        if (countMatch && !countMatch[1].includes(".")) {
          rCount = countMatch[1].replace(/,/g, "");
        }
      }

      // 3. Alternate Mobile Layout Check: "(4.6) | 98 ratings"
      if (!rValue || !rCount) {
        const altMatch = allText.match(
          /\((0\.\d+|[1-5](?:\.\d+)?)\)\s*(?:[\|・★*~-])?\s*([\d,]+)\s*(?:ratings?|reviews?)/i,
        );
        if (altMatch) {
          if (!rValue) rValue = altMatch[1];
          if (!rCount) rCount = altMatch[2].replace(/,/g, "");
        }
      }

      return { reviews: rCount, rating: rValue };
    })
    .catch(() => ({ reviews: null, rating: null }));

  const productData = {
    sku,
    source: "Walmart",
    title,
    price,
    description,
    reviews,
    rating,
  };

  if (!title && !price) {
    console.warn(
      `  [Walmart] Could not extract title or price for SKU ${sku}. Page URL: ${page.url()}`,
    );
  } else {
    console.log(`  [Walmart] ✓ Extracted data for SKU ${sku}:`);
    console.log(JSON.stringify(productData, null, 2));
  }

  return productData;
}

export async function processAmazonConcurrent(
  amazonSkus: SkuInput[],
  concurrencyLimit = 3,
) {
  if (amazonSkus.length === 0) return;
  console.log(
    `\nProcessing ${amazonSkus.length} Amazon SKUs with Worker Pool (Max Concurrency: ${concurrencyLimit})...`,
  );

  const activeWorkerCount = Math.min(amazonSkus.length, concurrencyLimit);
  const workers = Array.from({ length: activeWorkerCount }).map((_, i) => ({
    id: i,
    browser: null as any,
    port: 9322 + i, // Isolated ports: 9322, 9323, 9324...
  }));

  try {
    console.log(
      `[Amazon] Initializing ${activeWorkerCount} Chrome workers with staggered delays...`,
    );

    for (let i = 0; i < workers.length; i++) {
      const worker = workers[i];

      // Kill any leftover Chrome on this worker's port
      try {
        const { execSync } = await import("child_process");
        execSync(`kill $(lsof -t -i:${worker.port}) 2>/dev/null || true`, {
          stdio: "ignore",
        });
        await sleep(500);
      } catch {
        /* ignore */
      }

      console.log(
        `[Amazon] Spawning Worker ${worker.id} on port ${worker.port}...`,
      );
      worker.browser = await createBrowser(false, undefined, worker.id + 100);

      // Stagger worker launches
      if (i < workers.length - 1) {
        const startupDelay = 5000 + Math.random() * 5000;
        console.log(
          `[Amazon] Staggering next worker launch by ${Math.round(startupDelay / 1000)}s...`,
        );
        await sleep(startupDelay);
      }
    }

    // Shared queue for all workers
    const queue = [...amazonSkus];

    const workerPromises = workers.map(async (worker) => {
      while (queue.length > 0) {
        const skuObj = queue.shift();
        if (!skuObj) break;

        try {
          const productData = await runSingleAmazonExtraction(
            worker.browser,
            skuObj.SKU,
          );
          if (productData) {
            await writeToCSV([productData]);
          }
        } catch (error: any) {
          const msg = error?.message || String(error);
          logError(skuObj.SKU, "Amazon", `Worker ${worker.id}: ${msg}`);
          console.error(
            `[Worker ${worker.id}] Error extracting SKU ${skuObj.SKU}:`,
            error,
          );
        }

        // Small delay between requests on the same worker
        if (queue.length > 0) {
          const delay = 3000 + Math.random() * 4000;
          console.log(
            `[Worker ${worker.id}] Waiting ${Math.round(delay / 1000)}s before next item...`,
          );
          await sleep(delay);
        }
      }
    });

    await Promise.all(workerPromises);
  } finally {
    console.log(`[Amazon] All items processed. Shutting down workers...`);
    for (const worker of workers) {
      if (worker.browser) {
        await worker.browser.close().catch(() => null);
      }
      // Force-kill the port
      try {
        const { execSync } = await import("child_process");
        execSync(`kill $(lsof -t -i:${worker.port}) 2>/dev/null || true`, {
          stdio: "ignore",
        });
      } catch {
        /* ignore */
      }
    }
  }
}

// ===== HTTP-Based Walmart Extraction =====

function getRandomDesktopUA(): string {
  const uas = [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:121.0) Gecko/20100101 Firefox/121.0",
  ];
  return uas[Math.floor(Math.random() * uas.length)];
}

export async function runWalmartHttpExtraction(sku: string) {
  console.log(`\n--- [HTTP] Walmart extraction for SKU: ${sku} ---`);

  const ua = getRandomDesktopUA();
  const url = `https://www.walmart.com/ip/${sku}`;

  console.log(`  [HTTP] Fetching ${url}`);
  console.log(`  [HTTP] User-Agent: ${ua.substring(0, 50)}...`);

  try {
    const response = await fetch(url, {
      headers: {
        "User-Agent": ua,
        Accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "Accept-Encoding": "gzip, deflate, br",
        Referer: "https://www.google.com/",
        DNT: "1",
        Connection: "keep-alive",
        "Upgrade-Insecure-Requests": "1",
        "Sec-Fetch-Dest": "document",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Site": "cross-site",
        "Sec-Fetch-User": "?1",
        "Cache-Control": "max-age=0",
      },
      redirect: "follow",
    });

    console.log(`  [HTTP] Response status: ${response.status}`);

    if (response.status !== 200) {
      console.error(
        `  [HTTP] Non-200 status: ${response.status} ${response.statusText}`,
      );
      return null;
    }

    const html = await response.text();

    // Check if blocked
    if (html.includes("px-captcha") || html.includes("blocked")) {
      console.error(`  [HTTP] BLOCKED by PerimeterX even via HTTP`);
      return null;
    }

    // Try to extract from __NEXT_DATA__ (Walmart uses Next.js)
    const nextDataMatch = html.match(
      /<script\s+id="__NEXT_DATA__"\s+type="application\/json">([\s\S]*?)<\/script>/,
    );
    if (nextDataMatch) {
      console.log(`  [HTTP] Found __NEXT_DATA__, parsing...`);
      try {
        const nextData = JSON.parse(nextDataMatch[1]);
        const initialData = nextData?.props?.pageProps?.initialData?.data;
        const product =
          initialData?.product ||
          initialData?.contentLayout?.modules?.[0]?.product;

        if (product) {
          const productData = {
            sku,
            source: "Walmart",
            title: product.name || product.title || null,
            price:
              product.priceInfo?.currentPrice?.price?.toString() ||
              product.price?.toString() ||
              null,
            description:
              (product.shortDescription || product.description || "")
                .replace(/<[^>]*>/g, "")
                .substring(0, 500) || null,
            reviews:
              product.numberOfReviews?.toString() ||
              product.reviewCount?.toString() ||
              null,
            rating:
              product.averageRating?.toString() ||
              product.rating?.toString() ||
              null,
          };

          console.log(`  [HTTP] ✓ Extracted from __NEXT_DATA__:`);
          console.log(JSON.stringify(productData, null, 2));
          return productData;
        }
      } catch (parseErr) {
        console.warn(`  [HTTP] Failed to parse __NEXT_DATA__:`, parseErr);
      }
    }

    // Fallback: Try JSON-LD
    const jsonLdMatch = html.match(
      /<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/,
    );
    if (jsonLdMatch) {
      console.log(`  [HTTP] Trying JSON-LD fallback...`);
      try {
        const jsonLd = JSON.parse(jsonLdMatch[1]);
        const item = Array.isArray(jsonLd)
          ? jsonLd.find((j: any) => j["@type"] === "Product")
          : jsonLd;

        if (item && item["@type"] === "Product") {
          const productData = {
            sku,
            source: "Walmart",
            title: item.name || null,
            price:
              item.offers?.price?.toString() ||
              item.offers?.lowPrice?.toString() ||
              null,
            description: (item.description || "").substring(0, 500) || null,
            reviews: item.aggregateRating?.reviewCount?.toString() || null,
            rating: item.aggregateRating?.ratingValue?.toString() || null,
          };

          console.log(`  [HTTP] ✓ Extracted from JSON-LD:`);
          console.log(JSON.stringify(productData, null, 2));
          return productData;
        }
      } catch (parseErr) {
        console.warn(`  [HTTP] Failed to parse JSON-LD:`, parseErr);
      }
    }

    // Fallback: Try regex extraction from raw HTML
    console.log(`  [HTTP] Trying raw HTML regex fallback...`);
    const titleMatch = html.match(/<h1[^>]*>([^<]+)<\/h1>/);
    const priceMatch = html.match(/\"price\":(\d+\.?\d*)/);

    const productData = {
      sku,
      source: "Walmart",
      title: titleMatch ? titleMatch[1].trim() : null,
      price: priceMatch ? priceMatch[1] : null,
      description: null,
      reviews: null,
      rating: null,
    };

    if (productData.title || productData.price) {
      console.log(`  [HTTP] ✓ Extracted from raw HTML:`);
      console.log(JSON.stringify(productData, null, 2));
    } else {
      console.warn(`  [HTTP] Could not extract any data for SKU ${sku}`);
    }

    return productData;
  } catch (error) {
    console.error(`  [HTTP] Error fetching SKU ${sku}:`, error);
    return null;
  }
}

export async function processWalmartConcurrent(
  skus: SkuInput[],
  concurrencyLimit: number = 3,
) {
  console.log(
    `\nProcessing ${skus.length} Walmart SKUs utilizing a Worker Pool (Max Concurrency: ${concurrencyLimit})...`,
  );

  const activeWorkerCount = Math.min(skus.length, concurrencyLimit);
  const workers = Array.from({ length: activeWorkerCount }).map((_, i) => ({
    id: i,
    browser: null as any,
    needsWarmup: true,
  }));

  const queue = [...skus];

  try {
    console.log(
      `[Walmart] Initializing ${activeWorkerCount} Chrome workers with staggered delays...`,
    );

    for (let i = 0; i < workers.length; i++) {
      const worker = workers[i];

      // Kill any leftover Chrome on this worker's port
      try {
        const { execSync } = await import("child_process");
        execSync(`kill $(lsof -t -i:${9222 + worker.id}) 2>/dev/null || true`, {
          stdio: "ignore",
        });
        await sleep(500);
      } catch {
        /* ignore */
      }

      console.log(
        `[Walmart] Spawning Worker ${worker.id} on port ${9222 + worker.id}...`,
      );
      worker.browser = await createBrowser(false, undefined, worker.id);

      // Stagger worker launches
      if (i < workers.length - 1) {
        const startupDelay = 5000 + Math.random() * 5000;
        console.log(
          `[Walmart] Staggering next worker launch by ${Math.round(startupDelay / 1000)}s...`,
        );
        await sleep(startupDelay);
      }
    }

    // Distribute work to all workers actively pulling from the queue
    const workerPromises = workers.map(async (worker) => {
      while (queue.length > 0) {
        const skuObj = queue.shift();
        if (!skuObj) break; // queue empty

        const MAX_RETRIES = 3;
        let productData = null;

        for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
          try {
            const shouldWarmup = worker.needsWarmup;
            worker.needsWarmup = false; // Warmup only once per worker, on the very first attempt

            productData = await runSingleWalmartExtraction(
              worker.browser,
              skuObj.SKU,
              shouldWarmup,
            );

            if (productData) {
              await writeToCSV([productData]);
              break; // Success, move to next SKU
            }

            // productData is null (CAPTCHA blocked) — retry
            if (attempt < MAX_RETRIES) {
              const retryDelay = 5000 * attempt + Math.random() * 5000;
              console.log(
                `[Worker ${worker.id}] SKU ${skuObj.SKU} returned null (blocked). Retry ${attempt}/${MAX_RETRIES} in ${Math.round(retryDelay / 1000)}s...`,
              );
              await sleep(retryDelay);
            }
          } catch (error: any) {
            const msg = error?.message || String(error);
            logError(
              skuObj.SKU,
              "Walmart",
              `Worker ${worker.id} attempt ${attempt}: ${msg}`,
              attempt,
            );
            console.error(
              `[Worker ${worker.id}] Attempt ${attempt}/${MAX_RETRIES} error for SKU ${skuObj.SKU}:`,
              error,
            );
            if (attempt < MAX_RETRIES) {
              const retryDelay = 5000 * attempt + Math.random() * 5000;
              console.log(
                `[Worker ${worker.id}] Retrying in ${Math.round(retryDelay / 1000)}s...`,
              );
              await sleep(retryDelay);
            }
          }
        }

        if (!productData) {
          logError(
            skuObj.SKU,
            "Walmart",
            `Failed after ${MAX_RETRIES} attempts. Skipping.`,
          );
          console.warn(
            `[Worker ${worker.id}] SKU ${skuObj.SKU} failed after ${MAX_RETRIES} attempts. Skipping.`,
          );
        }

        // Small delay between requests on the same worker
        if (queue.length > 0) {
          const delay = 5000 + Math.random() * 5000;
          console.log(
            `[Worker ${worker.id}] Waiting ${Math.round(delay / 1000)}s before handling its next item...`,
          );
          await sleep(delay);
        }
      }
    });

    // Wait until the queue is completely drained by the workers
    await Promise.all(workerPromises);
  } finally {
    console.log(
      `[Walmart] All items processed. Shutting down worker browsers...`,
    );
    await Promise.all(
      workers.map(async (worker) => {
        if (worker.browser) {
          await worker.browser.close().catch(() => null);
        }
      }),
    );
  }
}

async function main() {
  const inputFile = process.argv[2] || "skus.json";
  const rawData = fs.readFileSync(inputFile, "utf-8");
  const skus: { skus: SkuInput[] } = JSON.parse(rawData);

  console.log(
    `Starting extraction process for ${skus.skus.length} items from ${inputFile}...`,
  );

  const amazonSkus = skus.skus.filter((s) => s.Type === "Amazon");
  const walmartSkus = skus.skus.filter((s) => s.Type === "Walmart");

  console.log(`\n\n=== STARTING EXTRACTION RUN ===\n\n`);

  // 1. Process Amazon SKUs concurrently
  if (amazonSkus.length > 0) {
    await processAmazonConcurrent(amazonSkus, 3);
  }

  // 2. Process Walmart SKUs leveraging the Worker Pool
  if (walmartSkus.length > 0) {
    await processWalmartConcurrent(walmartSkus, 3);
  }

  console.log("\nScraping completed.");
}

main().catch(console.error);
