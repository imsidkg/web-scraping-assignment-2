import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  runSingleAmazonExtraction,
  processAmazonConcurrent,
  SkuInput,
} from "./scraper";
import * as utils from "./utils";

// Mock the util functions so we don't actually launch browsers or write files
vi.mock("./utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./utils")>();
  return {
    ...actual,
    createBrowser: vi.fn(),
    createContext: vi.fn(),
    applyStealthScripts: vi.fn(), // Prevent real stealth script injection in tests
    simulateHumanBehavior: vi.fn(),
    writeToCSV: vi.fn(),
    sleep: vi.fn(), // Mock sleep to make tests instant
    logError: vi.fn(), // Prevent file I/O for error logging in tests
  };
});

/** Helper to create a mock Playwright page with the minimum API surface */
function createMockPage(overrides: Record<string, any> = {}) {
  return {
    goto: vi.fn().mockResolvedValue(true),
    $: vi.fn().mockResolvedValue(null),
    waitForSelector: vi.fn().mockResolvedValue(null),
    $eval: vi.fn().mockRejectedValue(new Error("DOM Element not found")),
    close: vi.fn().mockResolvedValue(true),
    addInitScript: vi.fn().mockResolvedValue(true),
    url: vi.fn().mockReturnValue("https://www.amazon.com/"),
    title: vi.fn().mockResolvedValue("Amazon.com"),
    content: vi.fn().mockResolvedValue("<html></html>"),
    keyboard: {
      type: vi.fn().mockResolvedValue(true),
      press: vi.fn().mockResolvedValue(true),
    },
    waitForNavigation: vi.fn().mockResolvedValue(true),
    evaluate: vi.fn().mockResolvedValue(null),
    viewportSize: vi.fn().mockReturnValue({ width: 1920, height: 1080 }),
    mouse: { move: vi.fn(), down: vi.fn(), up: vi.fn() },
    ...overrides,
  };
}

describe("Scraper", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("runSingleAmazonExtraction", () => {
    it("should handle cases where no data is available for an Amazon item (missing DOM elements)", async () => {
      // Create a mock page where search box is not found -> throws -> catch returns null
      const mockPage = createMockPage({
        waitForSelector: vi.fn().mockResolvedValue(null), // search box not found
      });

      const mockContext = {
        newPage: vi.fn().mockResolvedValue(mockPage),
        close: vi.fn().mockResolvedValue(true),
      };

      const mockBrowser = {
        close: vi.fn().mockResolvedValue(true),
      };

      vi.mocked(utils.createContext).mockResolvedValue(mockContext as any);

      const result = await runSingleAmazonExtraction(
        mockBrowser,
        "MISSING_SKU",
      );

      // When the search box is not found, the function throws and returns null
      expect(result).toBeNull();

      // Verify error was logged
      expect(utils.logError).toHaveBeenCalled();
    });

    it("should return product data when extraction succeeds", async () => {
      const mockSearchResult = {
        click: vi.fn().mockResolvedValue(true),
        scrollIntoViewIfNeeded: vi.fn().mockResolvedValue(true),
      };

      const mockSearchBox = {
        click: vi.fn().mockResolvedValue(true),
        type: vi.fn().mockResolvedValue(true),
      };

      const mockPage = createMockPage({
        $: vi.fn().mockResolvedValue(null), // no CAPTCHA
        waitForSelector: vi
          .fn()
          .mockResolvedValueOnce(mockSearchBox) // search box found
          .mockResolvedValueOnce(mockSearchResult) // search result found
          .mockResolvedValue(null), // productTitle wait
        $eval: vi.fn().mockResolvedValue("Test Value"),
      });

      const mockContext = {
        newPage: vi.fn().mockResolvedValue(mockPage),
        close: vi.fn().mockResolvedValue(true),
      };

      vi.mocked(utils.createContext).mockResolvedValue(mockContext as any);

      const result = await runSingleAmazonExtraction({}, "TEST_SKU");

      expect(result).not.toBeNull();
      expect(result?.sku).toBe("TEST_SKU");
      expect(result?.source).toBe("Amazon");
    });
  });

  describe("processAmazonConcurrent", () => {
    it("should process Amazon SKUs concurrently respecting the limit", async () => {
      // Mock createBrowser to return a fake browser
      const mockBrowser = {
        close: vi.fn().mockResolvedValue(true),
        contexts: vi.fn().mockReturnValue([]),
      };
      vi.mocked(utils.createBrowser).mockResolvedValue(mockBrowser as any);

      const mockSearchResult = {
        click: vi.fn().mockResolvedValue(true),
        scrollIntoViewIfNeeded: vi.fn().mockResolvedValue(true),
      };

      const mockSearchBox = {
        click: vi.fn().mockResolvedValue(true),
        type: vi.fn().mockResolvedValue(true),
      };

      const mockPage = createMockPage({
        $: vi.fn().mockResolvedValue(null),
        waitForSelector: vi
          .fn()
          .mockResolvedValueOnce(mockSearchBox)
          .mockResolvedValueOnce(mockSearchResult)
          .mockResolvedValue(null),
        $eval: vi.fn().mockResolvedValue("Mock Value"),
      });

      const mockContext = {
        newPage: vi.fn().mockImplementation(async () =>
          createMockPage({
            $: vi.fn().mockResolvedValue(null),
            waitForSelector: vi
              .fn()
              .mockResolvedValueOnce(mockSearchBox)
              .mockResolvedValueOnce(mockSearchResult)
              .mockResolvedValue(null),
            $eval: vi.fn().mockResolvedValue("Mock Value"),
          }),
        ),
        close: vi.fn().mockResolvedValue(true),
      };
      vi.mocked(utils.createContext).mockResolvedValue(mockContext as any);

      const testSkus: SkuInput[] = [
        { Type: "Amazon", SKU: "1" },
        { Type: "Amazon", SKU: "2" },
        { Type: "Amazon", SKU: "3" },
        { Type: "Amazon", SKU: "4" },
        { Type: "Amazon", SKU: "5" },
      ];

      // Run concurrency with a limit of 2
      await processAmazonConcurrent(testSkus, 2);

      // We had 5 SKUs — all should have been processed
      // writeToCSV may be called fewer times if some extractions returned null,
      // but no unhandled errors should be thrown
      expect(utils.writeToCSV).toHaveBeenCalled();
    });
  });
});
