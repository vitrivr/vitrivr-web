import type {FrontendView} from "./frontendSettings.ts";
import settings from "./frontendSettings.json" with {type: "json"};

export const queryTypeOptions = [
    {value: "clip", label: "CLIP"},
    {value: "siglip2", label: "SigLIP 2"},
    {value: "vlm", label: "VLM Captions"},
    {value: "emotions", label: "Emotions"},
    {value: "ocr", label: "OCR"},
    {value: "asr", label: "ASR"},
    {value: "person", label: "Person"},
    {value: "prak", label: "PraK"},
] as const;

export type Modality = typeof queryTypeOptions[number]["value"] | "filter";

export function isVbsSearchModality(value: string): boolean {
    return value === "siglip2" || value === "vlm";
}

/** Optional modalities appear in Settings only when enabled by the project's JSON configuration. */
export function settingsQueryModalities(view: FrontendView) {
    return queryTypeOptions.filter(({value}) => {
        if (view !== "VBS" && isVbsSearchModality(value)) return false;
        if (value === "emotions" || value === "prak" || value === "person") return settings.enabledQueryTypes.includes(value);
        return true;
    }).map(option => ({...option, disabled: view === "VBS" && option.value === "prak"}));
}

/** Configuration controls visibility and default order; schema restrictions still apply. */
export function enabledQueryModalities(schema = "", configured: readonly string[] = settings.enabledQueryTypes, frontendView: FrontendView = settings.frontendView as FrontendView) {
    const restricted = ["LHE", "MVK"].includes(schema.toUpperCase());
    return [...new Set(configured)].flatMap(value => {
        const option = queryTypeOptions.find(option => option.value === value);
        if (isVbsSearchModality(value) && (frontendView !== "VBS" || !["v3c", "lhe", "mvk"].includes(schema.toLowerCase()))) return [];
        if (!option || (option.value === "prak" && (schema.toLowerCase() !== "castle" || frontendView === "VBS")) || (restricted && (value === "asr" || value === "emotions"))) return [];
        return [{...option}];
    });
}
