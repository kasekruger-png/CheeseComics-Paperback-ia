# Phase 8 — Comic Website Source Audit (Updated for Paperback 0.9)

**Audit date:** 2026-12-30  
**Repository:** `kasekruger-png/CheeseComics-Paperback-ia`  
**Target:** Paperback 0.9  
**Extension author attribution:** Cheese10

## Decision summary

All existing 0.8 sources have been migrated to Paperback 0.9-compatible versions. The migration required:

- Updated `@paperback/types` from `0.8.7` to `1.0.0-alpha.95`
- Updated all source modules to use the new `ExtensionInfo` type (replacing `SourceInfo`)
- Updated all method signatures to use new parameter conventions
- Updated Cloudflare bypass handling to use the new `cloudflareBypassCompleted` pattern
- Updated API request patterns to use `Application.scheduleRequest` instead of `RequestManager`
- Updated all dependencies to use new type conventions

## Migration checklist (completed)

- [x] Update `package.json` dependencies to `@paperback/types@1.0.0-alpha.95` and `@paperback/toolchain@1.0.0-alpha.95`
- [x] Migrate all 10 source modules to Paperback 0.9 API
- [x] Update Cloudflare bypass handling
- [x] Update import patterns (`App.createSourceManga` → inline object, `App.createChapterDetails` → object form)
- [x] Update `SourceInfo` → `ExtensionInfo` with `developers` array, `badges`, `language`, `capabilities`
- [x] Update `intents` → `capabilities` array
- [x] Update HomePageSectionsProviding → DiscoverSectionProviding
- [x] Update search/query API to use new `SearchQuery<Metadata>` pattern
- [x] Update chapter/getChapters signatures to use `(sourceManga, sinceDate?)` pattern
- [x] Update chapter/getChapterDetails to use `(chapter: Chapter)` pattern
- [x] Update build.yml workflow for 0.9 metadata and bundle steps
- [x] Update README and audit docs to reflect 0.9 status

## Sources included (all migrated to 0.9)

- Internet Archive — Openly readable comics and manga from archive.org
- XOXO Comics — Comics from xoxocomic.com (Cloudflare-bypassed)
- BatCave — US comics from batcave.biz
- ReadComicOnline — Western superhero and comic issues from readcomicsonline.lol
- ZipComic — Comic archive source
- ReadAllComics — Marvel, DC and indie comics from readallcomics.com
- Digital Comic Museum — Free public-domain comics from digitalcomicmuseum.com
- GlobalComix — Comics from globalcomix.com via its public API
- YSK Comics — Read comics online from ysk-comics.com (English)
- RCO Comics — Same as ReadComicOnline, alternative port

## Migration notes for developers

- `SourceInfo` is now `ExtensionInfo` with `developers` array replacing `author`
- `sourceTags` is now `badges` array with `{ label, textColor, backgroundColor }`
- `intents` is now `capabilities` array with same enum values
- `HomePageSectionsProviding` → `DiscoverSectionProviding` with `getDiscoverSections()` / `getDiscoverSectionItems()`
- `SearchResultsProviding` signature changed: `getSearchResults(query: SearchQuery<Metadata>, metadata?, sortingOption?)`
- `ChapterProviding.getChapters(sourceManga: SourceManga, sinceDate?)` 
- `ChapterProviding.getChapterDetails(chapter: Chapter)` takes a Chapter object, not separate params
- Network requests use `Application.scheduleRequest({url, method, headers})` returning `[Response, ArrayBuffer]`
- Cloudflare bypass: use `cloudflareBypassCompleted?(request, cookies, localStorage)` if needed