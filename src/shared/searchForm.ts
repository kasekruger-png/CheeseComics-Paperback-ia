import {
    AdvancedSearchForm,
    InputRow,
    Section,
    SelectRow,
    type FormSectionElement,
    type JSONObject,
    type Metadata,
    type SearchQuery,
} from '@paperback/types'

export interface FilterOption {
    id: string
    title: string
}

export interface SelectFilterDef {
    kind: 'select'
    id: string
    title: string
    options: FilterOption[]
    maxItemCount?: number
}

export interface InputFilterDef {
    kind: 'input'
    id: string
    title: string
}

export type FilterDef = SelectFilterDef | InputFilterDef

export type SearchFilterMetadata = JSONObject & {
    selections?: Record<string, string[]>
    inputs?: Record<string, string>
}

export function readSelections(query: SearchQuery<Metadata>, id: string): string[] {
    const meta = query.metadata as SearchFilterMetadata | undefined
    const raw = meta?.selections?.[id]
    return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : []
}

export function readInput(query: SearchQuery<Metadata>, id: string): string {
    const meta = query.metadata as SearchFilterMetadata | undefined
    const raw = meta?.inputs?.[id]
    return typeof raw === 'string' ? raw.trim() : ''
}

class InputHandler {
    constructor(private readonly cb: (value: string) => Promise<void>) {}
    async onChange(value: string): Promise<void> {
        await this.cb(value)
    }
}

class SelectHandler {
    constructor(private readonly cb: (value: string[]) => Promise<void>) {}
    async onChange(value: string[]): Promise<void> {
        await this.cb(value)
    }
}

export class FilterSearchForm extends AdvancedSearchForm {
    private selections: Record<string, string[]> = {}
    private inputs: Record<string, string> = {}
    private readonly inputHandlers = new Map<string, InputHandler>()
    private readonly selectHandlers = new Map<string, SelectHandler>()

    constructor(
        private readonly defs: FilterDef[],
        initial?: Metadata,
    ) {
        super()
        const meta = initial as SearchFilterMetadata | undefined
        if (meta?.selections && typeof meta.selections === 'object') {
            for (const [k, v] of Object.entries(meta.selections)) {
                if (Array.isArray(v)) {
                    this.selections[k] = v.filter((x): x is string => typeof x === 'string')
                }
            }
        }
        if (meta?.inputs && typeof meta.inputs === 'object') {
            for (const [k, v] of Object.entries(meta.inputs)) {
                if (typeof v === 'string') {
                    this.inputs[k] = v
                }
            }
        }
    }

    private getInputHandler(id: string): InputHandler {
        let handler = this.inputHandlers.get(id)
        if (!handler) {
            handler = new InputHandler(async (value: string) => {
                this.inputs[id] = value
                this.reloadForm()
            })
            this.inputHandlers.set(id, handler)
        }
        return handler
    }

    private getSelectHandler(id: string): SelectHandler {
        let handler = this.selectHandlers.get(id)
        if (!handler) {
            handler = new SelectHandler(async (value: string[]) => {
                this.selections[id] = value
                this.reloadForm()
            })
            this.selectHandlers.set(id, handler)
        }
        return handler
    }

    override getSections(): FormSectionElement<unknown>[] {
        const items = this.defs.map((def) => {
            if (def.kind === 'input') {
                return InputRow(def.id, {
                    title: def.title,
                    value: this.inputs[def.id] ?? '',
                    onValueChange: Application.Selector(this.getInputHandler(def.id), 'onChange'),
                })
            }
            return SelectRow(def.id, {
                title: def.title,
                value: this.selections[def.id] ?? [],
                minItemCount: 0,
                maxItemCount: def.maxItemCount ?? def.options.length,
                layout: 'list',
                items: def.options,
                onValueChange: Application.Selector(this.getSelectHandler(def.id), 'onChange'),
            })
        })
        return [Section('filters', items)]
    }

    override getSearchQueryMetadata(): Metadata {
        return {
            selections: this.selections,
            inputs: this.inputs,
        }
    }
}
