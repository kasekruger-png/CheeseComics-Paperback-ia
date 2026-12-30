import { ContentRating, SourceIntents, type ExtensionInfo } from '@paperback/types'

export default {
    version: '1.0.0',
    name: 'Digital Comic Museum',
    icon: 'icon.png',
    developers: [{ name: 'Cheese10' }],
    description: 'Free public-domain comics (Golden Age and more) from digitalcomicmuseum.com.',
    contentRating: ContentRating.EVERYONE,
    language: 'en',
    badges: [{ label: 'Public Domain', textColor: '#FFFFFF', backgroundColor: '#6B7280' }],
    capabilities: [
        SourceIntents.CHAPTER_PROVIDING,
        SourceIntents.DISCOVER_SECTION_PROVIDING,
        SourceIntents.SEARCH_RESULT_PROVIDING,
    ],
} satisfies ExtensionInfo
