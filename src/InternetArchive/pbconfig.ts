import { ContentRating, SourceIntents, type ExtensionInfo } from '@paperback/types'

export default {
    version: '1.0.0',
    name: 'Internet Archive',
    icon: 'icon.png',
    developers: [{ name: 'Cheese10' }],
    description: 'Openly readable comics and manga from archive.org.',
    contentRating: ContentRating.MATURE,
    language: 'en',
    badges: [{ label: 'Multi', textColor: '#FFFFFF', backgroundColor: '#6B7280' }],
    capabilities: [
        SourceIntents.CHAPTER_PROVIDING,
        SourceIntents.DISCOVER_SECTION_PROVIDING,
        SourceIntents.SEARCH_RESULT_PROVIDING,
    ],
} satisfies ExtensionInfo
