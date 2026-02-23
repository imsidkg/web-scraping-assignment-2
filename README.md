# Web Scraper — Amazon & Walmart

A TypeScript web scraper built with [Patchright](https://github.com/nichochar/patchright) (a Playwright fork) that extracts product details from Amazon and Walmart for a list of SKUs.

## Features

- **Concurrent scraping** via a worker pool (configurable concurrency limit)
- **Anti-bot bypass**: Clean Chrome subprocess with stealth scripts, Bézier-curve mouse movements, warm-up browsing, and PerimeterX CAPTCHA auto-solver
- **Retries** with exponential backoff on failures
- **Error logging** to `errors.log`
- **CSV output** appended row-by-row via `csv-writer`

## Requirements

- Node.js (v18+)
- pnpm
- Google Chrome or Chromium installed

## Installation

```bash
pnpm install
```

## Usage

1. Ensure your `skus.json` file is present in the root directory:

   ```json
   {
     "skus": [
       { "Type": "Amazon", "SKU": "B0CT4BB651" },
       { "Type": "Walmart", "SKU": "5326288985" },
       { "Type": "Amazon", "SKU": "B01LR5S6HK" }
     ]
   }
   ```

2. Run the scraper:

   ```bash
   pnpm start
   ```

   The scraper will automatically launch Chrome instances, navigate to Amazon/Walmart, search for each SKU, and extract product data.

3. Run unit tests:
   ```bash
   pnpm test
   ```

## Outputs

| File               | Description                                                                              |
| ------------------ | ---------------------------------------------------------------------------------------- |
| `product_data.csv` | Scraped product data (SKU, Source, Title, Description, Price, Number of Reviews, Rating) |
| `errors.log`       | Timestamped log of all scraping failures, CAPTCHA blocks, and retry exhaustion           |

## Project Structure

```
/project-root
|-- /src
|   |-- scraper.ts          # Main scraper logic (Amazon + Walmart extractors, worker pools)
|   |-- utils.ts            # Browser management, stealth, CSV writing, error logging, retry logic
|   |-- scraper.test.ts     # Unit tests for scraper functions
|   |-- utils.test.ts       # Unit tests for utility functions
|-- skus.json               # Input SKU list
|-- package.json
|-- tsconfig.json
|-- README.md
```

## Assumptions

- **Local execution**: The script is designed to run on a local machine with a graphical Chrome installation. It auto-spawns Chrome subprocesses with remote debugging enabled.
- **Data availability**: Some products may not publicly display price (e.g., "See price in cart" on Amazon). In such cases, the price field will be `null`.
- **Network access**: The machine must have unrestricted HTTPS access to `amazon.com` and `walmart.com`.

## Limitations

- **Anti-bot detection**: Both Amazon and Walmart employ strict anti-bot systems. The scraper includes stealth measures (clean Chrome subprocess, human-like mouse movements, warm-up browsing), but may still be blocked on some environments, especially cloud/datacenter IPs.
- **Dynamic selectors**: E-commerce sites frequently A/B test their DOM structures. Fallback selectors are provided where possible, but selectors may break over time.
- **CAPTCHA dependence**: The PerimeterX auto-solver uses press-and-hold mouse simulation, which works in many cases but is not guaranteed. Manual intervention may be needed for complex visual CAPTCHAs.
- **Regional pricing**: Prices are extracted as-is and may reflect the user's detected region (e.g., INR vs USD).
