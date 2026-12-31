import { ContentRating, SourceIntents, type ExtensionInfo } from '@paperback/types'

export default {
    version: '1.1.1',
    name: 'ReadComicOnline',
    icon: 'icon.png',
    developers: [{ name: 'Cheese10' }],
    description: 'Marvel, DC and indie comics from readcomicsonline.ru. Open the source and complete the Cloudflare check if pages fail to load.',
    contentRating: ContentRating.EVERYONE,
    language: 'en',
    badges: [{ label: 'Comics', textColor: '#FFFFFF', backgroundColor: '#6B7280' }],
    capabilities: [
        SourceIntents.CHAPTER_PROVIDING,
        SourceIntents.DISCOVER_SECTION_PROVIDING,
        SourceIntents.SEARCH_RESULT_PROVIDING,
        SourceIntents.CLOUDFLARE_BYPASS_PROVIDING,
    ],
} satisfies ExtensionInfo
