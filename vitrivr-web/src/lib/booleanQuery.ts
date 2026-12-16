import {blockModalities} from "./blockModalities.ts";
import {VLM_PROMPT_LIMIT} from "./vlm.ts";
import {combineConditions, personCondition, type FilterCondition} from "./booleanFilters.ts";
import type {BlockState} from "../components/SearchCard.tsx";
import {selectedPersonNames, personFilterOptions} from "./personQuery.ts";

export function blockCondition(block: BlockState): FilterCondition | undefined {
    if (block.modalities) {
        const modes = blockModalities(block);
        return combineConditions(block.conditionMode ?? "all", [
            ...(["ocr", "asr"] as const).map(field => modes.includes(field) && block[`${field}Text`]?.trim()
                ? {type: "text" as const, field, text: block[`${field}Text`]!, match: block[`${field}Match`] ?? "fulltext"} : undefined),
            modes.includes("person") ? personCondition(block.personNames ?? [], personFilterOptions(block)) : undefined,
        ]);
    }
    const primary = (block.modality === "ocr" || block.modality === "asr") && block.textQuery.trim()
        ? {type: "text" as const, field: block.modality, text: block.textQuery, match: block.textMatch ?? "fulltext"} : undefined;
    const primaryCondition = primary && block.negatePrimary ? {type: "not" as const, condition: primary} : primary;
    const extra = block.conditions?.type === (block.conditionMode ?? "all") ? block.conditions.conditions : [block.conditions];
    return combineConditions(block.conditionMode ?? "all", [primaryCondition,
        personCondition(selectedPersonNames(block), personFilterOptions(block)), ...extra]);
}

export function booleanRetrieval(block: BlockState, limit = "1000", prefix = "", scope?: FilterCondition, model = "qwen") {
    const key = (value: string) => prefix ? `${prefix}-${value}` : value;
    const filter = combineConditions("all", [blockCondition(block), scope]);
    const modes = blockModalities(block);
    const inputs: Record<string, {type: "TEXT"; data: string}> = {};
    const operations: Record<string, unknown> = {};
    const sources: Record<string, string> = {};
    const addRankedSource = (name: string, field: string, input: string, text: string) => {
        inputs[key(input)] = {type: "TEXT", data: text};
        operations[key(name)] = {field, inputs: {text: key(input)}, parameters: {limit}, ...(filter ? {filter} : {})};
        sources[name] = key(name);
    };
    if (modes.includes("clip") || modes.includes("siglip2")) {
        const scene = block.textQuery.trim();
        if (!scene) throw new Error(modes.includes("siglip2") ? "Please enter a scene description for SigLIP 2." : "Please enter a CLIP query.");
        if (modes.includes("clip")) addRankedSource("scene", "clip", "sceneText", scene);
        if (modes.includes("siglip2")) addRankedSource("siglip2", "siglip2", "sceneText", scene);
    }
    if (modes.includes("vlm")) {
        const caption = (block.vlmText ?? (block.modality === "vlm" ? block.textQuery : "")).trim();
        if (block.captionSearch === "question") {
            if (!caption || caption.length > VLM_PROMPT_LIMIT) throw new Error(`Enter a question between 1 and ${VLM_PROMPT_LIMIT} characters.`);
            operations[key("questionCandidates")] = {factory: "QuestionCandidates", inputs: {},
                parameters: {model, question: caption, limit: "100"}, ...(filter ? {filter} : {})};
            operations[key("captions")] = {factory: "CaptionQuestion", inputs: {in: key("questionCandidates")},
                parameters: {model, question: caption}};
            sources.captions = key("captions");
        } else {
            if (!caption) throw new Error("Please enter a VLM caption query.");
            addRankedSource("captions", "vlmcaption", "captionText", caption);
        }
    }
    const rankedOutputs = Object.values(sources);
    if (rankedOutputs.length === 1) return {inputs, operations, output: rankedOutputs[0]};
    if (rankedOutputs.length > 1) {
        const output = key("rank-fusion");
        operations[output] = {factory: "ReciprocalRankFusion", inputs: sources, parameters: {limit}};
        return {inputs, operations, output};
    }
    if (!filter) throw new Error("Please add at least one nonempty condition.");
    return {inputs: {}, operations: {[key("matches")]: {factory: "FilteredRetrieval", inputs: {}, parameters: {limit, ...(block.retrievableType?.trim() ? {retrievableType: block.retrievableType.trim()} : {})}, filter}}, output: key("matches")};
}

export function appendBooleanLookups<T extends {inputs: object; operations: Record<string, unknown>; output: string}>(query: T) {
    return {inputs: query.inputs, operations: {...query.operations,
        relations: {factory: "RelationExpander", inputs: {in: query.output}, parameters: {outgoing: "partOf"}},
        aggregator: {factory: "ScoreAggregator", inputs: {in: "relations"}},
        timelookup: {factory: "FieldLookup", inputs: {in: "aggregator"}, parameters: {field: "time", keys: "start, end"}},
        filelookup: {factory: "ObjectFieldLookup", inputs: {in: "timelookup"}, parameters: {field: "file", predicates: "partOf", keys: "path"}},
    }, output: "filelookup"};
}
