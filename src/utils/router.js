import { generateContent } from "../model/fallback.js";
import { animeProfile, MEDIUM_ANIME, MEDIUM_MANGA } from "./anime.js";
import { movieProfile } from "./movie.js";

const rejected = () => ({
    is_anime_related: false,
    off_topic_part: false,
    needs_search: false,
    search_query: "",
    entity: { kind: "none", name: "" },
    search_kind: "news",
});

const clean = (value, max) =>
  String(value ?? "")
    .replace(/[\r\n]+/g, " ")
    .trim()
    .slice(0, max);

export const PROFILES = { anime: animeProfile, movie: movieProfile };

export const routeQuestion = async (question, { mode = "anime", context = "" } = {}) => {
    const text = String(question ?? "").slice(0, 500);
    const profile = PROFILES[mode];
    
  if (
    profile.offTopic.test(text) &&
    !profile.onTopic.some((pattern) => pattern.test(question))
  ) {
    return rejected();
  }
    
  const previous = clean(context, 600);
  const userContent =
    (previous
      ? `<konteks_sebelumnya>\n${previous}\n</konteks_sebelumnya>\n\n`
      : "") + `<pesan_user>\n${text}\n</pesan_user>`;
    
  const response = await generateContent({
      model: "gemini-3.5-flash-lite",
      contents: [
          {
              role: "user",
              parts: [{ text: userContent }],
          },
      ],
      config: {
          systemInstruction: profile.prompt,
          temperature: 0,
          responseMimeType: "application/json",
          maxOutputTokens: 200,
      },
  });
    
  const parsed = JSON.parse(
  	(response.text ?? "").replace(/```json|```/g, "").trim(),
  );
    
  const inScope = parsed[profile.scopeKey] === true;
  const kind = profile.kinds.has(parsed.entity?.kind) ? parsed.entity.kind : "none";
  const entity = {
      kind,
      name: kind === "none" ? "" : clean(parsed.entity?.name, 80),
  };
    
  if (!entity.name) entity.kind = "none";
    
  if (entity.kind === "anime" || entity.kind === "manga") {
      const asksAnime = MEDIUM_ANIME.test(text);
      const asksManga = MEDIUM_MANGA.test(text);
      
      if (asksAnime && !asksManga) entity.kind = "anime";
      else if (asksManga && !asksAnime) entity.kind = "manga";
  }
    
  const unfamiliar = Array.isArray(parsed.unfamiliar)
  	? parsed.unfamiliar
  		.map(n => clean(n, 60))
  		.filter(Boolean)
  		.slice(0, 3)
  	: [];
    
  const baseQuery = inScope ? clean(parsed.search_query, 120) || entity.name : "";
  const extra = unfamiliar.filter(
    (n) => !baseQuery.toLowerCase().includes(n.toLowerCase()),
  );
  const query = inScope ? clean(`${baseQuery} ${extra.join(" ")}`, 120) : "";
    
  const classifierWants = inScope && parsed.needs_search === true;
  const forced = inScope && !classifierWants && (profile.freshness.test(text) || unfamiliar.length > 0);
  const needsSearch = (classifierWants || forced) && Boolean(query);
    
  const searchKind = needsSearch && parsed.search_kind === "data" && unfamiliar.length === 0 ? "data" : "news";
    
  const result = {
    is_anime_related: inScope,
    off_topic_part: inScope && parsed.off_topic_part === true,
    needs_search: needsSearch,
    search_query: needsSearch ? query : "",
    entity,
    search_kind: searchKind,
  }
    
  return result;
};