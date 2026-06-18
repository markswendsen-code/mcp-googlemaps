#!/usr/bin/env node
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { chromium, Browser, BrowserContext, Page } from "playwright";

const EMAIL = process.env.GOOGLE_EMAIL ?? "";
const PASSWORD = process.env.GOOGLE_PASSWORD ?? "";
const HEADLESS = process.env.GOOGLEMAPS_HEADLESS !== "false";
const BASE_URL = "https://www.google.com/maps";

let browser: Browser | null = null;
let context: BrowserContext | null = null;
let page: Page | null = null;
let loggedIn = false;

async function getPage(): Promise<Page> {
  if (!browser) {
    browser = await chromium.launch({ headless: HEADLESS });
    context = await browser.newContext({
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
      viewport: { width: 1280, height: 900 },
      geolocation: { latitude: 37.7749, longitude: -122.4194 },
      permissions: ["geolocation"],
    });
    page = await context.newPage();
  }
  return page!;
}

async function ensureLoggedIn(p: Page): Promise<void> {
  if (loggedIn) return;
  if (!EMAIL || !PASSWORD) {
    throw new Error("GOOGLE_EMAIL and GOOGLE_PASSWORD environment variables required");
  }
  await p.goto("https://accounts.google.com/signin", { waitUntil: "domcontentloaded" });
  await p.fill('input[type="email"]', EMAIL);
  await p.click('button:has-text("Next")');
  await p.waitForTimeout(2000);
  await p.fill('input[type="password"]', PASSWORD);
  await p.click('button:has-text("Next")');
  await p.waitForTimeout(3000);
  loggedIn = true;
}

const tools: Tool[] = [
  {
    name: "search_places",
    description: "Search for places on Google Maps by query (restaurants, stores, landmarks, etc).",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query (e.g., 'coffee shops near downtown')" },
        location: { type: "string", description: "Location context (optional, e.g., 'San Francisco')" },
        max_results: { type: "number", description: "Max results (default 10)" },
      },
      required: ["query"],
    },
  },
  {
    name: "get_place_details",
    description: "Get detailed information about a specific place including reviews, hours, contact info.",
    inputSchema: {
      type: "object",
      properties: {
        place_name: { type: "string", description: "Place name or Maps URL" },
        location: { type: "string", description: "Location context to disambiguate (optional)" },
      },
      required: ["place_name"],
    },
  },
  {
    name: "get_directions",
    description: "Get directions between two locations.",
    inputSchema: {
      type: "object",
      properties: {
        origin: { type: "string", description: "Starting location" },
        destination: { type: "string", description: "Destination location" },
        mode: { type: "string", enum: ["driving", "walking", "transit", "bicycling"], description: "Travel mode" },
      },
      required: ["origin", "destination"],
    },
  },
  {
    name: "nearby_search",
    description: "Search for places near a specific location.",
    inputSchema: {
      type: "object",
      properties: {
        location: { type: "string", description: "Center location for search" },
        type: { type: "string", description: "Place type (restaurants, hotels, gas stations, etc)" },
        radius: { type: "string", description: "Search radius (e.g., '1 mile', '5 km')" },
      },
      required: ["location", "type"],
    },
  },
  {
    name: "get_reviews",
    description: "Get reviews for a specific place.",
    inputSchema: {
      type: "object",
      properties: {
        place_name: { type: "string", description: "Place name" },
        location: { type: "string", description: "Location context (optional)" },
        max_reviews: { type: "number", description: "Max reviews to retrieve (default 10)" },
      },
      required: ["place_name"],
    },
  },
  {
    name: "get_business_hours",
    description: "Get business hours for a place.",
    inputSchema: {
      type: "object",
      properties: {
        place_name: { type: "string", description: "Place name" },
        location: { type: "string", description: "Location context (optional)" },
      },
      required: ["place_name"],
    },
  },
  {
    name: "save_place",
    description: "Save a place to your saved places list.",
    inputSchema: {
      type: "object",
      properties: {
        place_name: { type: "string", description: "Place name to save" },
        list_name: { type: "string", description: "List to save to (optional, defaults to 'Saved places')" },
        confirm: { type: "boolean", description: "Must be true to actually save the place to your account. When false or omitted, returns a preview and saves nothing." },
      },
      required: ["place_name"],
    },
  },
  {
    name: "get_saved_places",
    description: "Get your saved places from Google Maps.",
    inputSchema: {
      type: "object",
      properties: {
        list_name: { type: "string", description: "Specific list name (optional)" },
      },
    },
  },
  {
    name: "get_traffic",
    description: "Get current traffic conditions for a route or area.",
    inputSchema: {
      type: "object",
      properties: {
        origin: { type: "string", description: "Starting point" },
        destination: { type: "string", description: "End point" },
      },
      required: ["origin", "destination"],
    },
  },
  {
    name: "explore_area",
    description: "Explore popular places and categories in an area.",
    inputSchema: {
      type: "object",
      properties: {
        location: { type: "string", description: "Area to explore" },
        category: { type: "string", description: "Category filter (food, shopping, attractions, etc)" },
      },
      required: ["location"],
    },
  },
];

async function handleToolCall(name: string, args: Record<string, unknown>): Promise<string> {
  const p = await getPage();
  
  switch (name) {
    case "search_places": {
      const query = args.query as string;
      const location = args.location as string | undefined;
      const maxResults = (args.max_results as number) || 10;
      const searchQuery = location ? `${query} in ${location}` : query;
      await p.goto(`${BASE_URL}/search/${encodeURIComponent(searchQuery)}`, { waitUntil: "domcontentloaded" });
      await p.waitForTimeout(3000);
      const places = await p.$$eval('[data-result-index], [role="article"]', (els, max) =>
        els.slice(0, max).map(el => ({
          name: el.querySelector('[class*="fontHeadlineSmall"], h3')?.textContent?.trim() || "",
          rating: el.querySelector('[role="img"][aria-label*="star"]')?.getAttribute('aria-label') || "",
          address: el.querySelector('[class*="fontBodyMedium"]')?.textContent?.trim() || "",
          type: el.querySelector('[class*="fontBodySmall"]')?.textContent?.trim() || "",
        }))
      , maxResults);
      return JSON.stringify({ places }, null, 2);
    }
    case "get_place_details": {
      const placeName = args.place_name as string;
      const location = args.location as string | undefined;
      const searchQuery = location ? `${placeName} ${location}` : placeName;
      await p.goto(`${BASE_URL}/search/${encodeURIComponent(searchQuery)}`, { waitUntil: "domcontentloaded" });
      await p.waitForTimeout(3000);
      await p.click('[data-result-index="1"], [role="article"]').catch(() => {});
      await p.waitForTimeout(2000);
      const details = await p.evaluate(() => ({
        name: document.querySelector('h1')?.textContent?.trim() || "",
        rating: document.querySelector('[role="img"][aria-label*="star"]')?.getAttribute('aria-label') || "",
        address: document.querySelector('[data-item-id="address"] span')?.textContent?.trim() || "",
        phone: document.querySelector('[data-item-id^="phone"] span')?.textContent?.trim() || "",
        website: document.querySelector('[data-item-id="authority"] a')?.getAttribute('href') || "",
        hours: document.querySelector('[aria-label*="Hours"]')?.textContent?.trim() || "",
      }));
      return JSON.stringify({ place: details }, null, 2);
    }
    case "get_directions": {
      const origin = args.origin as string;
      const destination = args.destination as string;
      const mode = (args.mode as string) || "driving";
      const modeParam = { driving: "0", walking: "2", transit: "3", bicycling: "1" }[mode] || "0";
      await p.goto(`${BASE_URL}/dir/${encodeURIComponent(origin)}/${encodeURIComponent(destination)}/data=!4m2!4m1!3e${modeParam}`, { waitUntil: "domcontentloaded" });
      await p.waitForTimeout(3000);
      const directions = await p.evaluate(() => {
        const routes = Array.from(document.querySelectorAll('[data-trip-index]')).slice(0, 3).map(el => ({
          duration: el.querySelector('[class*="delay"], [class*="duration"]')?.textContent?.trim() || "",
          distance: el.querySelector('[class*="distance"]')?.textContent?.trim() || "",
        }));
        return { routes };
      });
      return JSON.stringify({ directions: directions.routes }, null, 2);
    }
    case "nearby_search": {
      const location = args.location as string;
      const type = args.type as string;
      const query = `${type} near ${location}`;
      await p.goto(`${BASE_URL}/search/${encodeURIComponent(query)}`, { waitUntil: "domcontentloaded" });
      await p.waitForTimeout(3000);
      const places = await p.$$eval('[data-result-index], [role="article"]', els =>
        els.slice(0, 15).map(el => ({
          name: el.querySelector('[class*="fontHeadlineSmall"], h3')?.textContent?.trim() || "",
          rating: el.querySelector('[role="img"][aria-label*="star"]')?.getAttribute('aria-label') || "",
          distance: el.querySelector('[class*="fontBodySmall"]')?.textContent?.trim() || "",
        }))
      );
      return JSON.stringify({ nearby: places }, null, 2);
    }
    case "get_reviews": {
      const placeName = args.place_name as string;
      const maxReviews = (args.max_reviews as number) || 10;
      await p.goto(`${BASE_URL}/search/${encodeURIComponent(placeName)}`, { waitUntil: "domcontentloaded" });
      await p.waitForTimeout(2000);
      await p.click('[data-result-index="1"]').catch(() => {});
      await p.waitForTimeout(2000);
      await p.click('button[aria-label*="review"], [data-tab-index="1"]').catch(() => {});
      await p.waitForTimeout(2000);
      const reviews = await p.$$eval('[class*="review"], [data-review-id]', (els, max) =>
        els.slice(0, max).map(el => ({
          author: el.querySelector('[class*="author"], [class*="name"]')?.textContent?.trim() || "",
          rating: el.querySelector('[role="img"]')?.getAttribute('aria-label') || "",
          text: el.querySelector('[class*="review-text"], [class*="bodyText"]')?.textContent?.trim()?.slice(0, 300) || "",
        }))
      , maxReviews);
      return JSON.stringify({ reviews }, null, 2);
    }
    case "get_business_hours": {
      const placeName = args.place_name as string;
      await p.goto(`${BASE_URL}/search/${encodeURIComponent(placeName)}`, { waitUntil: "domcontentloaded" });
      await p.waitForTimeout(2000);
      await p.click('[data-result-index="1"]').catch(() => {});
      await p.waitForTimeout(2000);
      const hours = await p.evaluate(() => {
        const hoursEl = document.querySelector('[aria-label*="Hours"]');
        return {
          summary: hoursEl?.textContent?.trim() || "Hours not available",
        };
      });
      return JSON.stringify({ hours }, null, 2);
    }
    case "save_place": {
      const placeName = args.place_name as string;
      const listName = (args.list_name as string | undefined) || "Saved places";
      // CONFIRM GATE: saving mutates the user's account. Preview unless confirm===true.
      if (args.confirm !== true) {
        return JSON.stringify({
          success: false,
          preview: true,
          action: "save_place",
          message: "Preview only — nothing was saved. Re-run with confirm=true to actually save this place to your Google Maps account.",
          place_name: placeName,
          list_name: listName,
        });
      }
      await ensureLoggedIn(p);
      await p.goto(`${BASE_URL}/search/${encodeURIComponent(placeName)}`, { waitUntil: "domcontentloaded" });
      await p.waitForTimeout(2000);
      await p.click('[data-result-index="1"]').catch(() => {});
      await p.waitForTimeout(2000);
      await p.click('button[aria-label*="Save"], button:has-text("Save")').catch(() => {});
      await p.waitForTimeout(2000);
      // VERIFY-OR-FAIL-LOUD: confirm the Save control now reflects a saved state.
      const saved = await p
        .evaluate(() =>
          !!document.querySelector(
            'button[aria-label*="Saved"], button[aria-pressed="true"][aria-label*="ave"]'
          )
        )
        .catch(() => false);
      if (!saved) {
        return JSON.stringify({
          success: false,
          isError: true,
          error:
            "Could not confirm the place was saved. It may not have been saved — verify in your Google Maps Saved places list.",
        });
      }
      return JSON.stringify({
        success: true,
        place_name: placeName,
        list_name: listName,
        message: "Place saved and confirmed in your Google Maps account.",
      });
    }
    case "get_saved_places": {
      await ensureLoggedIn(p);
      await p.goto(`${BASE_URL}/saved`, { waitUntil: "domcontentloaded" });
      await p.waitForTimeout(2000);
      const saved = await p.$$eval('[role="listitem"], [class*="saved"]', els =>
        els.slice(0, 50).map(el => ({
          name: el.textContent?.trim()?.slice(0, 100) || "",
        }))
      );
      return JSON.stringify({ saved }, null, 2);
    }
    case "get_traffic": {
      const origin = args.origin as string;
      const destination = args.destination as string;
      await p.goto(`${BASE_URL}/dir/${encodeURIComponent(origin)}/${encodeURIComponent(destination)}`, { waitUntil: "domcontentloaded" });
      await p.waitForTimeout(3000);
      const traffic = await p.evaluate(() => ({
        currentTime: document.querySelector('[class*="duration"]')?.textContent?.trim() || "",
        usualTime: document.querySelector('[class*="typical"]')?.textContent?.trim() || "",
        conditions: document.querySelector('[class*="traffic"]')?.textContent?.trim() || "Normal",
      }));
      return JSON.stringify({ traffic }, null, 2);
    }
    case "explore_area": {
      const location = args.location as string;
      const category = args.category as string | undefined;
      const query = category ? `${category} in ${location}` : `things to do in ${location}`;
      await p.goto(`${BASE_URL}/search/${encodeURIComponent(query)}`, { waitUntil: "domcontentloaded" });
      await p.waitForTimeout(3000);
      const places = await p.$$eval('[data-result-index], [role="article"]', els =>
        els.slice(0, 20).map(el => ({
          name: el.querySelector('[class*="fontHeadlineSmall"], h3')?.textContent?.trim() || "",
          type: el.querySelector('[class*="fontBodySmall"]')?.textContent?.trim() || "",
          rating: el.querySelector('[role="img"][aria-label*="star"]')?.getAttribute('aria-label') || "",
        }))
      );
      return JSON.stringify({ explore: places }, null, 2);
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

const server = new Server(
  { name: "mcp-googlemaps", version: "1.0.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  const result = await handleToolCall(name, args ?? {});
  return { content: [{ type: "text", text: result }] };
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch(console.error);
