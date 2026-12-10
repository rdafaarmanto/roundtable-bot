import {
  ANIME_DOMAINS,
  ANIME_OFF_TOPIC_PATTERNS,
  ANIME_SEARCH_PATTERNS,
  COMMUNITY_DOMAINS,
} from "./anime.js";

export const needsWebSearch = (question) => {
    if (ANIME_OFF_TOPIC_PATTERNS.test(question)) return false;
    
    return ANIME_SEARCH_PATTERNS.some((pattern) => pattern.test(question));
};

const pickResults = (results, total = 5, communityMax = 2) => {
    const picked = [];
    let community = 0;
    
    for (const r of results) {
        if (isCommunity(r.url) && ++community > communityMax) continue;
        picked.push(r);
        if (picked.length === total) break;
    }
    return picked;
}

export const searchWeb = async (query, { domains = ANIME_DOMAINS }) => {
    const apiKey = process.env.TAVILY_API_KEY;
    const baseUrl = process.env.TAVILY_API_URL;
    
    if (!apiKey) throw new Error("Tavily API key belum dikonfigurasi.");
    
    const response = await fetch(baseUrl, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
        },
        body: JSON.stringify({
            api_key: apiKey,
            query,
            topic: "general",
            search_depth: "basic",
            max_results: 10,
            include_answer: false,
            ...(domains ? { include_domains: domains } : {})
        }),
        signal: AbortSignal.timeout(10000),
    });
    
    if (!response.ok) throw new Error(`Tavily API Error: ${response.status}: ${await response.text()}`);
    
    const data = await response.json();
    
      const hostOf = (url) => {
        try {
          return new URL(url).hostname.replace(/^www\./, "");
        } catch {
          return url;
        }
      };

      const inList = (host) =>
        !domains || domains.some((d) => host === d || host.endsWith(`.${d}`));

      console.log("[tavily]", {
        query,
        whitelist: domains ? "ya" : "tidak",
        results: (data.results ?? []).map((r) => {
          const host = hostOf(r.url);
          return { host, inList: inList(host) };
        }),
      });
    
    return pickResults(data.results ?? []).map((result) => ({
        title: result.title,
        url: result.url,
        content: result.content,
    }));
};

const isCommunity = (url) => {
    try {
        return COMMUNITY_DOMAINS.test(new URL(url).hostname);
    } catch (error) {
        return false;
    }
}

export const formatSearchResults = (results) => {
    if (!results.length) return "Tidak ada hasil pencarian yang ditemukan.";
    
    return results.map((result, index) => 
                      	`[Sumber ${index + 1}]\n` +
                       	`Jenis: ${isCommunity(result.url) ? "komunitas (diskusi atau wiki yang bisa disunting siapa saja, bisa salah)" : "referensi"}\n` +
                        `Judul: ${result.title}\n` +
                        `URL: ${result.url}\n` +
                        `Konten: ${result.content}`,
                      ).join("\n\n");
};