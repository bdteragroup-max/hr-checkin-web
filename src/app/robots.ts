import type { MetadataRoute } from "next";

/**
 * Private internal HR system: block all search engine crawlers,
 * AI training scrapers, and automated indexers.
 */
export default function robots(): MetadataRoute.Robots {
    return {
        rules: [
            {
                userAgent: "*",
                disallow: "/",
            },
            {
                userAgent: [
                    "GPTBot",
                    "ChatGPT-User",
                    "OAI-SearchBot",
                    "ClaudeBot",
                    "Claude-Web",
                    "anthropic-ai",
                    "CCBot",
                    "Google-Extended",
                    "Bytespider",
                    "PetalBot",
                    "Amazonbot",
                    "FacebookBot",
                    "Meta-ExternalAgent",
                    "AhrefsBot",
                    "SemrushBot",
                    "MJ12bot",
                    "DotBot",
                ],
                disallow: "/",
            },
        ],
    };
}
