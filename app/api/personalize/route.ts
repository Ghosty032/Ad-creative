import { NextRequest, NextResponse } from "next/server";

// Extend the default API route timeout (default is ~90s in dev)
export const maxDuration = 150; // seconds

/** Server-side request timeout for the LLM call */
const LLM_TIMEOUT_MS = 120_000;

/**
 * Fetch the landing page HTML and extract a trimmed version.
 * We strip scripts, styles, and excessive whitespace to keep the
 * token count low when sending to the LLM.
 */
async function fetchPageHTML(url: string): Promise<string> {
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      },
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    let html = await res.text();

    // Remove scripts, styles, SVGs to reduce noise
    html = html.replace(/<script[\s\S]*?<\/script>/gi, "");
    html = html.replace(/<style[\s\S]*?<\/style>/gi, "");
    html = html.replace(/<svg[\s\S]*?<\/svg>/gi, "");
    html = html.replace(/<!--[\s\S]*?-->/g, "");

    // Collapse whitespace
    html = html.replace(/\s+/g, " ").trim();

    // Truncate to ~4000 chars to stay within token limits
    if (html.length > 4000) {
      html = html.substring(0, 4000) + "...";
    }

    return html;
  } catch (err) {
    console.error("Failed to fetch page:", err);
    return "";
  }
}

/** Build the system prompt — this gives the model real page context */
function buildPrompt(pageHTML: string): string {
  return `You are a CRO (Conversion Rate Optimization) specialist. You enhance EXISTING landing pages to match ad creatives — you do NOT replace the page.

You will receive:
1. The actual HTML of the landing page
2. An ad creative description

Your job: Identify specific text on the page that should be modified to align with the ad creative. You must use EXACT text from the page HTML in the "original" field so we can do find-and-replace.

Return ONLY valid JSON (no markdown fences, no extra text):
{
  "ad_analysis": {
    "headline": "string",
    "cta": "string",
    "tone": "string",
    "audience": "string",
    "key_message": "string",
    "visual_theme": "string"
  },
  "page_analysis": {
    "page_title": "string",
    "current_headline": "string",
    "current_subheadline": "string",
    "current_cta": "string",
    "current_tone": "string",
    "main_sections": ["string","string"]
  },
  "modifications": [
    {
      "section": "Page Title",
      "original": "EXACT text from the page HTML",
      "modified": "replacement text",
      "reasoning": "why this improves conversion",
      "cro_principle": "Message Match"
    }
  ],
  "match_score": {
    "before": 25,
    "after": 82,
    "label": "Message Match Score"
  }
}

CRITICAL RULES:
- The "original" field MUST contain EXACT text that appears in the provided HTML. We will do a literal find-and-replace.
- Include 4-6 modifications covering: page title/headline, subheadline/tagline, CTA button text, product descriptions, and navigation/banner text.
- Do NOT invent sections that don't exist on the page. Only modify text that is actually there.
- Keep modifications surgical — change only the text, not the HTML structure.
${pageHTML ? `\nHere is the actual page HTML:\n${pageHTML}` : ""}`;
}

export async function POST(req: NextRequest) {
  try {
    const { adUrl, adDescription, pageUrl } = await req.json();

    if (!pageUrl) {
      return NextResponse.json(
        { error: "Landing page URL is required" },
        { status: 400 }
      );
    }

    if (!adUrl && !adDescription) {
      return NextResponse.json(
        { error: "Ad creative URL or description is required" },
        { status: 400 }
      );
    }

    const apiKey = process.env.NVIDIA_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: "NVIDIA API key not configured" },
        { status: 500 }
      );
    }

    // Step 1: Fetch the actual landing page HTML
    console.log("Fetching page HTML:", pageUrl);
    const pageHTML = await fetchPageHTML(pageUrl);
    console.log("Fetched HTML length:", pageHTML.length);

    // Step 2: Build the prompt
    const systemPrompt = buildPrompt(pageHTML);

    const userParts = [];
    if (adUrl) userParts.push(`Ad URL: ${adUrl}`);
    if (adDescription) userParts.push(`Ad: ${adDescription}`);
    userParts.push(`Landing page URL: ${pageUrl}`);
    userParts.push(
      "Analyze the page HTML above and return ONLY the JSON with targeted text replacements. The 'original' field must be EXACT text from the HTML."
    );

    // Step 3: Call the LLM
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), LLM_TIMEOUT_MS);

    try {
      const response = await fetch(
        "https://integrate.api.nvidia.com/v1/chat/completions",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          signal: controller.signal,
          body: JSON.stringify({
            model: "meta/llama-3.1-70b-instruct",
            messages: [
              {
                role: "user",
                content: systemPrompt + "\n\n" + userParts.join("\n"),
              },
            ],
            temperature: 0.3,
            top_p: 0.8,
            max_tokens: 1500,
            stream: false,
          }),
        }
      );

      clearTimeout(timeout);

      if (!response.ok) {
        const errorBody = await response.text();
        console.error("NVIDIA API error:", response.status, errorBody);
        return NextResponse.json(
          { error: `NVIDIA API returned ${response.status}: ${errorBody}` },
          { status: 502 }
        );
      }

      const data = await response.json();
      console.log("NVIDIA API usage:", JSON.stringify(data.usage));

      const rawText = data.choices?.[0]?.message?.content || "";

      // Strip markdown fences
      const cleaned = rawText.replace(/```json|```/g, "").trim();
      const jsonStart = cleaned.indexOf("{");
      const jsonEnd = cleaned.lastIndexOf("}");

      if (jsonStart === -1 || jsonEnd === -1) {
        console.error(
          "No JSON found in response:",
          rawText.substring(0, 500)
        );
        return NextResponse.json(
          { error: "Model did not return valid JSON. Please try again." },
          { status: 502 }
        );
      }

      const parsed = JSON.parse(cleaned.slice(jsonStart, jsonEnd + 1));

      if (!parsed.modifications || !Array.isArray(parsed.modifications)) {
        console.error("Missing modifications array");
        return NextResponse.json(
          { error: "Invalid response structure. Please try again." },
          { status: 502 }
        );
      }

      // Step 4: Fetch the FULL (uncleaned) HTML and apply modifications
      let fullHTML = "";
      try {
        const fullRes = await fetch(pageUrl, {
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
          },
          signal: AbortSignal.timeout(15_000),
        });
        fullHTML = await fullRes.text();
      } catch {
        console.error("Failed to re-fetch full HTML for preview");
      }

      if (fullHTML) {
        // Apply each modification as a text replacement on the actual HTML
        let modifiedHTML = fullHTML;
        for (const mod of parsed.modifications) {
          if (mod.original && mod.modified) {
            // Escape special regex chars in the original text
            const escaped = mod.original.replace(
              /[.*+?^${}()|[\]\\]/g,
              "\\$&"
            );
            // Replace first occurrence only
            modifiedHTML = modifiedHTML.replace(
              new RegExp(escaped, "i"),
              mod.modified
            );
          }
        }

        // Convert relative URLs to absolute so images/CSS load in the iframe
        const baseUrl = new URL(pageUrl);
        const base = baseUrl.origin;

        // Add <base> tag so relative URLs resolve correctly
        modifiedHTML = modifiedHTML.replace(
          /<head([^>]*)>/i,
          `<head$1><base href="${base}/">`
        );

        parsed.enhanced_preview_html = modifiedHTML;
      }

      return NextResponse.json(parsed);
    } finally {
      clearTimeout(timeout);
    }
  } catch (err: unknown) {
    console.error("Personalize API error:", err);

    if (err instanceof DOMException && err.name === "AbortError") {
      return NextResponse.json(
        { error: "The AI model took too long to respond. Please try again." },
        { status: 504 }
      );
    }

    const message =
      err instanceof Error ? err.message : "Internal server error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
