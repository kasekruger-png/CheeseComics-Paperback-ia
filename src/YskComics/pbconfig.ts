import { ContentRating, SourceIntents, type ExtensionInfo } from '@paperback/types'

export default {
    version: '1.0.1',
    name: 'YSK Comics',
    icon: 'icon.png',
    developers: [{ name: 'Cheese10' }],
    description: 'Read comics online from ysk-comics.com (English).',
    contentRating: ContentRating.MATURE,
    language: 'en',
    badges: [{ label: 'Comics', textColor: '#FFFFFF', backgroundColor: '#6B7280' }],
    capabilities: [
        SourceIntents.CHAPTER_PROVIDING,
        SourceIntents.DISCOVER_SECTION_PROVIDING,
        SourceIntents.SEARCH_RESULT_PROVIDING,
    ],
} satisfies ExtensionInfo
