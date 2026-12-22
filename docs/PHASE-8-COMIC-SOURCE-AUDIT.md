# Phase 8 — Comic Website Source Audit

**Audit date:** 2026-12-22  
**Repository:** `kasekruger-png/CheeseComics-Paperback-ia`  
**Target:** Paperback 0.8  
**Extension author attribution:** Cheese10

## Decision summary

No new website source is included in this phase. A Paperback source must be able to retrieve comic pages, not merely link to a catalog, and must have a defensible basis for displaying the site's metadata and page images. The reviewed candidates either lack verifiable redistribution/integration permission or explicitly prohibit automated-reader behavior. Do not add scrapers for those sites, do not reuse their image URLs, and do not attempt to defeat Cloudflare or other access controls.

Digital Comic Museum is the best follow-up candidate because it describes its collection as individually researched public-domain Golden Age comics. However, this audit did not verify a public API or explicit permission for third-party automated extraction/reader integration. It remains **pending written permission or a documented permitted interface**, not an approved source.

## Candidate matrix

| Candidate | Site structure observed | Permission / terms assessment | API / permitted integration | Paperback 0.8 decision | Metadata, images, search, browse, pagination | Content rating |
|---|---|---|---|---|---|---|
| Digital Comic Museum (user supplied .com; currently indexed frontend observed at https://digitalcomicmuseum.org/preview/) | Search field; All Comics, Latest, Top Rated, Most Downloaded, Publishers; publisher/category browse; reader URLs use an issue identifier and page number. | The museum says it researches files and considers its collection public domain. A site-wide grant for third-party automated access, image reuse, or republishing was not verified. Terms/robots endpoints were not readable in this audit. | No official public API or extension interface found. Obtain written permission for automated catalog/page access and confirm image reuse before coding. | **Conditional candidate — do not ship yet.** | Covers/details: catalog and reader expose comic titles and page images in browser; full cover/description fields not exhaustively tested. Search: visible, not endpoint-tested. Browse: yes, visible sections and publishers/categories. Pagination: not verified. Page sequence: reader exposes numbered pages; direct page-image extraction not approved. | No formal age/content rating found. Treat as **unrated / mixed historical catalog**; do not label it universally all-ages. |
| GlobalComix | Search/browse catalog, series pages, releases/chapters, reader previews, creator/publisher pages. | Terms prohibit copying/distributing site content without prior written authorization, prohibit framing without consent, and restrict robots/scrapers/offline readers and automated extraction. Gold content is licensed for viewing through GlobalComix, not redistributed to a third-party reader. | No public third-party reading API or permission to extract page images verified. | **Do not integrate as a reader source.** A simple outbound link is the only approach clearly compatible with the site's personal non-commercial linking clause; ask GlobalComix for written API/reader permission for anything deeper. | Catalog metadata is visible on site; no permission to mirror covers, descriptions, or page images. Search/browse exist on site; extension pagination/API access not approved. | Terms say some material is not suitable for users under 18. No single rating applies to all content. |
| Newcomics.org | Requested hostname could not be reliably opened or independently tied to a current canonical site during this audit. | No verified rights statements or redistribution permission. | No official API or permitted integration found. | **Exclude pending exact URL and written rights evidence.** | Not verified. | Unknown / unrated. |
| GetComics (getcomics.org) | WordPress-style catalog with Marvel/DC and publisher categories, posts, search, and archives. | Its About page says it compiles comic files from various internet sources and did not originally rip/upload them. That is not evidence that rights holders authorized redistribution. Its terms do not grant a Paperback reader permission to copy comic content. | No official API or permission for extension extraction found. | **Exclude.** Do not scrape or package its Marvel/DC files. | Site navigation and catalog posts exist; this does not establish permission to retrieve covers, descriptions, or pages. | No reliable site-wide rating; catalog may be mixed. |
| NewComic.info (possible meaning of “Newcomicinfo”) | Third-party descriptions associate the domain with downloadable CBR/CBZ comic releases, including Marvel/DC. The site itself and its current ownership/terms were not verified. | No verifiable publisher authorization or site grant for redistribution. | No official API or permitted integration found. | **Exclude.** | Not verified to an integration standard. | Unknown / unrated. |
| ComicSnake (comicsnake.com) | Catalog page lists weekly packs, publishers/series, comic formats, and numbered result pages. It lists Marvel and DC material. | No verified publisher licenses or permission to redistribute those works through a third-party reader. | No official API or permitted integration found. | **Exclude.** | Search/catalog navigation appears present; page-image extraction, cover reuse, and pagination API not approved or verified. | No reliable site-wide rating; mixed catalog. |
| YSK Comics (ysk-comics.com/en) | Public comic catalog and publisher/title pages; site advertises free reading and PDF downloads. | Site claims its content is legally available, but its copyright/DMCA page describes a notice-and-takedown process and does not itself document licenses for each title or grant third-party redistribution rights. | No official public API or third-party reader permission verified. Contact the operator and obtain written permission plus title-level rights evidence. | **Pending permission; do not ship.** | Catalog browsing is visible. Search, pagination, cover reuse, descriptions, and page-image retrieval were not independently validated for permitted automated use. | No single site-wide rating verified; treat as unrated/mixed. |
| WeLib (user supplied welib search URL) | Site has been reported as a large shadow-library catalog. | A November 9, 2026 federal default judgment awarded publishers damages and ordered disabling of WeLib domains and hosting. It is not a lawful comic distribution source for this project. | No API/integration. | **Exclude.** | Not applicable. | Not applicable. |

## Marvel and DC

No reviewed third-party site established authorization to redistribute current Marvel or DC issues into Paperback. A free download link, user-uploaded file, DMCA policy, or Cloudflare challenge is not a license.

For this repository, do not implement Marvel/DC page extraction from GetComics, NewComic.info, ComicSnake, WeLib, or other unlicensed mirrors. Prefer publisher-authorized free previews, publisher apps/websites, or library lending services for those catalogs. An official publisher API, where available, must be assessed separately for its actual rights scope; metadata access does not imply page-image redistribution rights.

## Paperback 0.8 engineering requirements

For any source approved in a future phase:

- Keep one independent source folder, identifier, icon, parser, and test suite per website.
- Attribute the source module to **Cheese10** while retaining all upstream notices/licenses.
- Implement only the Paperback 0.8 interfaces supported by the repository's pinned `@paperback/types` dependency.
- Implement search, browse/home sections, details, chapters/issues, and page lists independently.
- Retrieve covers, descriptions, and page images only where the site's terms and the content license allow it.
- Use stable source IDs and site-native IDs; do not couple unrelated sites to one parser.
- Do not automate login, solve or evade Cloudflare challenges, rotate identities, or bypass rate limits/access controls. If a site requires human verification, stop and use the site's permitted user-facing flow.
- Add offline fixtures and per-source tests before adding a source to the release bundle.
- A source is not “tested” until TypeScript compilation, offline parser tests, and an authorized live smoke test pass.

## Status and deliverables

- Existing repository workflow run #60 on `main` completed successfully on 2026-12-22. This verifies the existing repository build, not any Phase 8 source.
- No Phase 8 source module or ZIP bundle was generated because none of the candidates had both verified permission and a supported integration method at audit time.
- This report is the Phase 8 research deliverable. A DCM module can be reconsidered after written permission for automated catalog/page access and image display is obtained. GlobalComix requires explicit written authorization for any reader/API integration.
