import { ContentRating, SourceIntents, type ExtensionInfo } from '@paperback/types'

export default {
    version: '1.0.3',
    name: 'GlobalComix',
    icon: 'icon.png',
    developers: [{ name: 'Cheese10' }],
    description: 'Comics from globalcomix.com via its public API. Gold/locked chapters are listed with a lock marker but cannot be read without an account.',
    contentRating: ContentRating.MATURE,
    language: 'en',
    badges: [{ label: 'Comics', textColor: '#FFFFFF', backgroundColor: '#6B7280' }],
    capabilities: [
        SourceIntents.CHAPTER_PROVIDING,
        SourceIntents.DISCOVER_SECTION_PROVIDING,
        SourceIntents.SEARCH_RESULT_PROVIDING,
    ],
} satisfies ExtensionInfo
