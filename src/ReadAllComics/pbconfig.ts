import { ContentRating, SourceIntents, type ExtensionInfo } from '@paperback/types'

export default {
    version: '1.0.1',
    name: 'ReadAllComics',
    icon: 'icon.png',
    developers: [{ name: 'Cheese10' }],
    description: 'Marvel, DC and indie comics from readallcomics.com. If it shows errors, open the source and complete the site check.',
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
