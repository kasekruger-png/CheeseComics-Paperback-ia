import { ContentRating, SourceIntents, type ExtensionInfo } from '@paperback/types'

export default {
    version: '1.0.1',
    name: 'RCO Comics',
    icon: 'icon.png',
    developers: [{ name: 'Cheese10' }],
    description: 'Western superhero and comic issues from readcomicsonline.lol (DC, Marvel, Image and more).',
    contentRating: ContentRating.MATURE,
    language: 'en',
    badges: [{ label: 'Comics', textColor: '#FFFFFF', backgroundColor: '#6B7280' }],
    capabilities: [
        SourceIntents.CHAPTER_PROVIDING,
        SourceIntents.DISCOVER_SECTION_PROVIDING,
        SourceIntents.SEARCH_RESULT_PROVIDING,
    ],
} satisfies ExtensionInfo
