// SPDX-FileCopyrightText: 2026 The Inkdex maintainers
//
// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  type Chapter,
  type ChapterDetails,
  ContentRating,
  type DiscoverSection,
  type DiscoverSectionItem,
  DiscoverSectionType,
  type SourceManga,
  type Tag,
  type TagSection,
} from "@paperback/types";
import type { Cheerio, CheerioAPI } from "cheerio";
import type { Element } from "domhandler"; // Import Element from domhandler

import { getUseHQThumbnails, getUsePostIds } from "./forms";
import type { MadaraGeneric } from "./main";
import { decryptData, extractVariableValues } from "./utils";

export class MadaraParser {
  async parseMangaDetails(
    $: CheerioAPI,
    mangaId: string,
    source: MadaraGeneric,
  ): Promise<SourceManga> {
    const title: string = Application.decodeHTMLEntities(
      $("h1.mtp-title, .mtp-title h1, h1").first().text().trim(),
    );

    const secondaryTitleBox = $(".mtp-alt").first().length
      ? $(".mtp-alt").first()
      : $("h5:contains(Alternative), h5:contains(Alt Name(s))").parent().next();
    const secondaryTitles: string[] = [];

    for (const title of secondaryTitleBox
      .text()
      .trim()
      .split(/\s*[/,;]\s*/)) {
      if (title == "" || !title) {
        continue;
      }

      secondaryTitles.push(Application.decodeHTMLEntities(title?.trim()));
    }

    const author: string = Application.decodeHTMLEntities(
      $("div.author-content").first().text().replace("\\n", "").trim(),
    ).replace("Updating", "");
    const artist: string = Application.decodeHTMLEntities(
      $("div.artist-content").first().text().replace("\\n", "").trim(),
    ).replace("Updating", "");
    const synopsis: string = Application.decodeHTMLEntities(
      $(".mtp-summary .mtp-lead").first().text().trim() ||
        $("div.description-summary, div.summary-container, div.manga-excerpt")
          .first()
          .text()
          .trim() ||
        $('meta[property="og:description"]').first().attr("content") ||
        $('meta[name="description"]').first().attr("content") ||
        "",
    )
      .replace("Show more", "")
      .trim();

    const canonical = $('link[rel="canonical"]').first().attr("href") ?? "";
    const shareUrl: string = canonical.startsWith(`${source.domain}/series/`)
      ? canonical
      : /^[1-9]\d*$/.test(mangaId)
        ? `${source.domain}/?p=${mangaId}`
        : `${source.domain}/${await source.getDirectoryPath()}/${mangaId}`;

    const rating: number = (Number($("#averagerate").text().trim()) || 0) / 10;

    const image = await this.getCoverSrc(
      $(".mtp-cover img, div.summary_image img").first(),
      source,
      $('meta[property="og:image"]').first().attr("content"),
    );
    const parsedStatus: string =
      $(".mtp-status").first().text().trim() ||
      $("div.summary-content", $("div.post-content_item").last()).text().trim();

    let status: string;
    switch (parsedStatus.toUpperCase()) {
      case "COMPLETED":
        status = "Completed";
        break;
      default:
        status = "Ongoing";
        break;
    }

    let contentRating = source.defaultContentRating;

    // Firstly check if the 18+ badge is present on the item
    const adultBadge = $(".mtp-pill-adult, span.manga-title-badges.custom.adult");
    if (adultBadge.length) {
      contentRating = ContentRating.ADULT;
    }

    const genres: Tag[] = [];
    for (const obj of $(".mtp-genres a[href], div.genres-content a[href]").toArray()) {
      const title = $(obj).text().trim();
      const href = $(obj).attr("href")?.trim() ?? "";
      const id = (href.split(/[?#]/)[0] ?? "").replace(/\/+$/, "").split("/").pop() ?? "";

      if (!title || !id || href === "#") continue;

      // If item contains NSFW, set item to adult
      if (["adult", "mature"].includes(title.toLowerCase())) {
        contentRating = ContentRating.ADULT;
      }

      genres.push({ title: title, id: id });
    }
    const tagGroups: TagSection[] = [{ title: "genres", id: "genres", tags: genres }];

    return {
      mangaId,
      mangaInfo: {
        shareUrl: shareUrl,
        rating: rating,
        primaryTitle: title,
        secondaryTitles: secondaryTitles,
        thumbnailUrl: image,
        author: author,
        artist: artist,
        tagGroups: tagGroups,
        synopsis: synopsis,
        contentRating: contentRating,
        status: status,
      },
    };
  }

  parseChapterList($: CheerioAPI, sourceManga: SourceManga, source: MadaraGeneric): Chapter[] {
    const chapters: Chapter[] = [];
    const links = $(".mtp-ch a.mtp-ch-a[href]").toArray();
    const seen = new Set<string>();
    for (const obj of links) {
      const link = $(obj);
      const href = link.attr("href")?.trim() ?? "";
      const path = (href.split(/[?#]/)[0] ?? "").replace(/\/+$/, "");
      if (!path || !path.includes("/chapter-")) continue;
      const id = path.split("/").pop() ?? "";
      if (!id || seen.has(id)) continue;
      seen.add(id);

      const chapName =
        link.find(".mtp-ch-nm").first().text().trim() ||
        link.closest(".mtp-ch").find(".mtp-ch-nm").first().text().trim() ||
        id;
      const number =
        id.match(/(?:chapter|ch)[-_ ]*(\d+(?:[._-]\d+)?)/i)?.[1] ??
        chapName.match(/(?:chapter|ch)[.\s-]*(\d+(?:\.\d+)?)/i)?.[1];
      const chapNum = Number.parseFloat((number ?? "0").replace(/[-_]/g, "."));
      const time = link.closest(".mtp-ch").find("time").first();
      const rawDate = time.attr("datetime") ?? time.attr("title") ?? time.text().trim();
      const parsedDate = this.parseDate(rawDate);
      // Unknown publication times must not become a different date on each refresh.
      const publishDate = Number.isFinite(parsedDate.getTime()) ? parsedDate : new Date(0);
      chapters.push({
        sourceManga,
        chapterId: id,
        langCode: source.language,
        chapNum: Number.isFinite(chapNum) ? chapNum : 0,
        title: Application.decodeHTMLEntities(chapName),
        publishDate,
        sortingIndex: 0,
        volume: 0,
      });
    }
    // Preserve ID strings; sort by chapter number with stable source order for ties.
    chapters.sort((a, b) => b.chapNum - a.chapNum);
    chapters.forEach((chapter, index) => {
      chapter.sortingIndex = chapters.length - index;
    });

    return chapters;
  }

  async parseChapterDetails(
    $: CheerioAPI,
    chapter: Chapter,
    selector: string,
    source: MadaraGeneric,
  ): Promise<ChapterDetails> {
    const pages: string[] = [];

    for (const obj of $(selector).get()) {
      const page = await this.getImageSrc($(obj) as Cheerio<Element>, source);
      if (!page) {
        console.log(
          `Could not parse pages for mangaId:${chapter.sourceManga.mangaId} chapterId:${chapter.chapterId}`,
        );
        continue;
      }
      pages.push(encodeURI(page));
    }

    return {
      id: chapter.chapterId,
      mangaId: chapter.sourceManga.mangaId,
      pages: pages,
    };
  }

  async parseProtectedChapterDetails(
    $: CheerioAPI,
    chapter: Chapter,
    selector: string,
    source: MadaraGeneric,
  ): Promise<ChapterDetails> {
    if (!$(selector).length) {
      return this.parseChapterDetails($, chapter, selector, source);
    }

    const variables = extractVariableValues(
      // @ts-expect-error It's fine
      $(selector).get()[0].children[0].data,
    );
    if (!("chapter_data" in variables) || !("wpmangaprotectornonce" in variables)) {
      throw new Error(
        `Could not parse page for mangaId:${chapter.sourceManga.mangaId} chapterId:${chapter.chapterId}. Reason: Lacks sufficient data`,
      );
    }

    const chapterList = await decryptData(
      variables["chapter_data"],
      variables["wpmangaprotectornonce"],
    );
    const pages: string[] = [];

    chapterList.forEach((page: string) => {
      pages.push(encodeURI(page));
    });

    return {
      id: chapter.chapterId,
      mangaId: chapter.sourceManga.mangaId,
      pages: pages,
    };
  }

  async parseDiscoverSections(
    $: CheerioAPI,
    section: DiscoverSection,
    source: MadaraGeneric,
  ): Promise<DiscoverSectionItem[]> {
    const items: DiscoverSectionItem[] = [];

    // MangaDistrict's current cards expose the post ID on the card itself.
    // Keep the original numeric manga IDs and ignore non-manga video cards.
    for (const obj of $("div.page-item-detail:not(.video)").toArray()) {
      const titleLink = $(".post-title a[href]", obj).first();
      const title = titleLink.text().trim();
      const href = titleLink.attr("href")?.trim() ?? "";
      const postId = $(obj).attr("data-post-id") ?? "";
      if (!title || !href || href === "#" || !/^[1-9]\d*$/.test(postId)) {
        continue;
      }
      const slug = (href.split(/[?#]/)[0] ?? "").replace(/\/+$/, "").split("/").pop() ?? "";
      if (!slug) continue;
      const image = await this.getListingCover($("img", obj).first(), source, postId, slug);
      const subtitle = $("span.font-meta.chapter", obj).first().text().trim();

      switch (section.type) {
        case DiscoverSectionType.featured:
          items.push({
            mangaId: getUsePostIds(source.usePostIds) ? postId : slug,
            imageUrl: image,
            title: Application.decodeHTMLEntities(title),
            supertitle: Application.decodeHTMLEntities(subtitle),
            type: "featuredCarouselItem",
          });
          break;

        case DiscoverSectionType.prominentCarousel:
          items.push({
            mangaId: getUsePostIds(source.usePostIds) ? postId : slug,
            imageUrl: image,
            title: Application.decodeHTMLEntities(title),
            subtitle: Application.decodeHTMLEntities(subtitle),
            type: "prominentCarouselItem",
          });
          break;

        case DiscoverSectionType.simpleCarousel:
          items.push({
            mangaId: getUsePostIds(source.usePostIds) ? postId : slug,
            imageUrl: image,
            title: Application.decodeHTMLEntities(title),
            subtitle: Application.decodeHTMLEntities(subtitle),
            type: "simpleCarouselItem",
          });
          break;
      }
    }

    return items;
  }

  async parseSearchTags($: CheerioAPI): Promise<TagSection[]> {
    const genres: Tag[] = [];

    for (const obj of $(".checkbox-group div label").toArray()) {
      const title = $(obj).text().trim();
      const id = $(obj).attr("for") ?? "";

      if (!id || !title) {
        continue;
      }

      genres.push({ title: title, id: id });
    }

    const TagSections: TagSection[] = [{ title: "Genres", id: "genres", tags: genres }];

    return TagSections;
  }

  async parseSearchResults($: CheerioAPI, source: MadaraGeneric) {
    const results = [];

    for (const obj of $(source.searchMangaSelector).toArray()) {
      const titleLink = $(".post-title a[href]", obj).first();
      const href = titleLink.attr("href")?.trim() ?? "";
      const title = titleLink.text().trim();
      const postId = $(obj).attr("data-post-id") ?? "";
      if (!href || href === "#" || !title || !/^[1-9]\d*$/.test(postId)) {
        continue;
      }
      const slug = (href.split(/[?#]/)[0] ?? "").replace(/\/+$/, "").split("/").pop() ?? "";
      if (!slug) continue;
      const image = await this.getListingCover($("img", obj).first(), source, postId, slug);
      const rating: string = $(source.searchRatingSelector, obj).text().trim() ?? "";
      const subtitle: string = $("span.font-meta.chapter", obj).text().trim();

      results.push({
        postId: postId,
        slug: slug,
        image: image,
        title: Application.decodeHTMLEntities(title),
        subtitle: Application.decodeHTMLEntities(
          [subtitle, rating ? `⭐${rating}` : ""].filter(Boolean).join(" | "),
        ),
      });
    }

    return results;
  }

  parseDirectoryPath($: CheerioAPI, source: MadaraGeneric): string {
    // Parse path from first search result
    const searchResult = $(source.searchMangaSelector).first();
    const searchResultPath: string =
      ($("a", searchResult).attr("href") ?? "").replace(/\/$/, "").split("/").slice(-2).shift() ??
      "";
    if (searchResultPath) {
      return searchResultPath;
    }

    // Fallback: Parse path from meta property
    const url = $('meta[property="og:url"]').attr("content") ?? "";
    const fullPath = url.replace(source.domain, "");
    const pathSegment = (fullPath.split("/")[1] ?? "").trim();
    if (pathSegment) {
      return pathSegment;
    }

    return "manga";
  }

  // Cover-only handling. Do not change the chapter reader's image extraction.
  private normalizeCoverUrl(value: string | undefined, source: MadaraGeneric): string {
    let url = (value ?? "").trim();
    if (url.startsWith("//")) url = `https:${url}`;
    else if (url.startsWith("/")) url = `${source.domain}${url}`;
    // Inline placeholders are not usable remote cover images.
    return /^https?:\/\/[^/\s]+/i.test(url) ? url : "";
  }

  private async getCoverSrc(
    image: Cheerio<Element> | undefined,
    source: MadaraGeneric,
    metadataImage?: string,
  ): Promise<string> {
    // Keep the existing behavior for normal covers, including thumbnail settings.
    try {
      const existing = this.normalizeCoverUrl(await this.getImageSrc(image, source), source);
      if (existing) return encodeURI(existing);
    } catch {
      // An invalid URL should not prevent the remaining fallbacks from being checked.
    }

    for (const candidate of [
      image?.attr("data-src"),
      image?.attr("data-lazy-src"),
      image?.attr("data-original"),
      image?.attr("data-cfsrc"),
      image?.attr("data-srcset")?.trim().split(/\s+/)[0],
      image?.attr("srcset")?.trim().split(/\s+/)[0],
      image?.attr("src"),
      metadataImage,
    ]) {
      const valid = this.normalizeCoverUrl(candidate, source);
      if (valid) return valid;
    }
    return "";
  }

  private async getListingCover(
    image: Cheerio<Element>,
    source: MadaraGeneric,
    postId: string,
    slug: string,
  ): Promise<string> {
    const cover = await this.getCoverSrc(image, source);
    if (cover) return cover;

    // If a card contains only a placeholder, use its normal series metadata.
    // Fail softly so one unavailable cover cannot break the entire listing.
    try {
      const mangaId = getUsePostIds(source.usePostIds) ? postId : slug;
      const details = await source.getMangaDetails(mangaId);
      return this.normalizeCoverUrl(details.mangaInfo.thumbnailUrl, source);
    } catch {
      return "";
    }
  }

  // Utils
  async getImageSrc(
    imageObj: Cheerio<Element> | undefined,
    source: MadaraGeneric,
  ): Promise<string> {
    let image: string | undefined;
    if (typeof imageObj?.attr("data-src") != "undefined" && imageObj?.attr("data-src") != "") {
      image = imageObj?.attr("data-src");
    } else if (
      typeof imageObj?.attr("data-lazy-src") != "undefined" &&
      imageObj?.attr("data-lazy-src") != ""
    ) {
      image = imageObj?.attr("data-lazy-src");
    } else if (typeof imageObj?.attr("srcset") != "undefined" && imageObj?.attr("srcset") != "") {
      image = imageObj?.attr("srcset")?.split(" ")[0] ?? "";
    } else if (typeof imageObj?.attr("src") != "undefined" && imageObj?.attr("src") != "") {
      image = imageObj?.attr("src");
    } else if (
      typeof imageObj?.attr("data-cfsrc") != "undefined" &&
      imageObj?.attr("data-cfsrc") != ""
    ) {
      image = imageObj?.attr("data-cfsrc");
    } else {
      image = "";
    }

    if (getUseHQThumbnails()) {
      image = image?.replace(/-\d+x\d+/g, "");
    }

    if (image?.startsWith("/")) {
      image = source.domain + image;
    }

    image = image?.trim().replace(/(\s{2,})/gi, "");

    image = image?.replace(/http:\/\/\//g, "http://"); // only changes urls with http protocol
    image = image?.replace(/http:\/\//g, "https://");
    // Malforumed url fix (Turns https:///example.com into https://example.com (or the http:// equivalent))
    image = image?.replace(/https:\/\/\//g, "https://"); // only changes urls with https protocol

    return decodeURI(Application.decodeHTMLEntities(image ?? ""));
  }

  parseDate = (date: string): Date => {
    date = date.toUpperCase();

    if (date.includes("LESS THAN AN HOUR") || date.includes("JUST NOW")) {
      return new Date();
    }

    if (date.includes("YESTERDAY")) {
      return new Date(Date.now() - 86400000);
    }

    const timeUnits: Record<string, number> = {
      YEAR: 31556952000,
      MONTH: 2592000000,
      WEEK: 604800000,
      DAY: 86400000,
      HOUR: 3600000,
      MINUTE: 60000,
      SECOND: 1000,
    };

    const match = date.match(/(\d+)\s*(YEAR|MONTH|WEEK|DAY|HOUR|MINUTE|SECOND)/);
    if (match) {
      const [, numStr, unit] = match;
      const number = Number(numStr);
      return new Date(Date.now() - number * timeUnits[unit!]!);
    }

    return new Date(date);
  };

  idCleaner(str: string): string {
    let cleanId: string | null = str;
    cleanId = cleanId.replace(/\/$/, "");
    cleanId = cleanId.split("/").pop() ?? null;

    if (!cleanId) throw new Error(`Unable to parse id for ${str}`);
    return cleanId;
  }
}
