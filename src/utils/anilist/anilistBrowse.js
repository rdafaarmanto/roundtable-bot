import { cachedSearch, norm, request } from "./anilist.js";

const MEDIA_FIELDS = `
  id siteUrl type format status isAdult
  episodes duration chapters volumes
  season seasonYear countryOfOrigin averageScore genres
  title { romaji english native }
  startDate { year month day }
  endDate { year month day }
  coverImage { large color }
  bannerImage
  nextAiringEpisode { episode airingAt }
  studios(isMain: true) { nodes { name } }
  description(asHtml: false)
`;

const MEDIA_LIST_QUERY = `
  query ($search: String, $type: MediaType) {
    Page(perPage: 5) {
      media(search: $search, type: $type, isAdult: false, sort: SEARCH_MATCH) {
        ${MEDIA_FIELDS}
      }
    }
  }
`;

const MEDIA_BY_ID_QUERY = `
  query ($id: Int) {
    Media(id: $id) {
      ${MEDIA_FIELDS}
    }
  }
`;

const CHARACTER_FIELDS = `
  id siteUrl
  name { full native alternative }
  image { large }
  gender age
  dateOfBirth { month day }
  favourites
  description(asHtml: false)
  media(perPage: 4, sort: POPULARITY_DESC) {
    nodes { siteUrl isAdult title { romaji english } }
  }
`;

const CHARACTER_LIST_QUERY = `
  query ($search: String) {
    Page(perPage: 5) {
      characters(search: $search, sort: SEARCH_MATCH) {
        ${CHARACTER_FIELDS}
      }
    }
  }
`;

const CHARACTER_BY_ID_QUERY = `
  query ($id: Int) {
    Character(id: $id) {
      ${CHARACTER_FIELDS}
    }
  }
`;

const isVisibleCharacter = (character) => {
  const nodes = character?.media?.nodes ?? [];
  return !(nodes.length > 0 && nodes.every((node) => node.isAdult));
};

const toResult = (cached) => ({
  status:
    cached.status === "unavailable"
      ? "unavailable"
      : cached.items.length
        ? "found"
        : "not_found",
  items: cached.items,
});

export const searchMediaList = async (name, type) =>
  toResult(
    await cachedSearch(`anilist:v2:list:${type}:${norm(name)}`, async () => {
      const data = await request(MEDIA_LIST_QUERY, { search: name, type });

      return { items: (data?.Page?.media ?? []).filter((m) => !m.isAdult) };
    }),
  );

export const getMediaById = async (id) =>
  toResult(
    await cachedSearch(`anilist:v2:media:${id}`, async () => {
      const data = await request(MEDIA_BY_ID_QUERY, { id: Number(id) });
      const media = data?.Media;

      return { items: media && !media.isAdult ? [media] : [] };
    }),
  );

export const searchCharacterList = async (name) =>
  toResult(
    await cachedSearch(`anilist:v2:chars:${norm(name)}`, async () => {
      const data = await request(CHARACTER_LIST_QUERY, { search: name });

      return {
        items: (data?.Page?.characters ?? []).filter(isVisibleCharacter),
      };
    }),
  );

export const getCharacterById = async (id) =>
  toResult(
    await cachedSearch(`anilist:v2:char:${id}`, async () => {
      const data = await request(CHARACTER_BY_ID_QUERY, { id: Number(id) });
      const character = data?.Character;

      return {
        items: character && isVisibleCharacter(character) ? [character] : [],
      };
    }),
  );
