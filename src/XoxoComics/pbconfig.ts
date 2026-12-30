import { ContentRating, SourceIntents, type ExtensionInfo } from '@paperback/types'

export default {
    version: '2.0.1',
    name: 'XOXO Comics',
    icon: 'icon.png',
    developers: [{ name: 'Cheese10' }],
    description: 'Comics from xoxocomic.com. If it shows errors, open the source and complete the Cloudflare check.',
    contentRating: ContentRating.MATURE,
    language: 'en',
    badges: [{ label: 'Comics', textColor: '#FFFFFF', backgroundColor: '#6B7280' }],
    capabilities: [
        SourceIntents.CHAPTER_PROVIDING,
        SourceIntents.DISCOVER_SECTION_PROVIDING,
        SourceIntents.SEARCH_RESULT_PROVIDING,
        SourceIntents.CLOUDFLARE_BYPASS_PROVIDING,
    ],
} satisfies ExtensionInfo
