/**
 * SearchCard
 *
 * The main search interface for building queries, executing retrieval,
 * and displaying search results.
 *
 * Features:
 * - Supports single-block and multi-block query building
 * - Supports multiple modalities such as CLIP, emotions, OCR, and ASR
 * - Supports schema selection and schema-based restrictions
 * - Displays retrieved media results with filtering and pagination
 * - Stores raw API responses for debugging
 * - Supports keyboard shortcut submission with Ctrl/Cmd + Enter
 * - Saves vectors for later nearest-neighbor browsing
 *
 * Behavior:
 * - Validates query blocks before search
 * - Builds either a text, image, emotion, or temporal query
 * - Sends the query to the retrieval backend
 * - Maps backend retrievables into UI media items
 * - Stores clip vectors for later reuse
 * - Supports deduplicating video results when enabled
 * - Resets UI state and results through the reset action
 *
 * State and context:
 * - Uses `useSearch` for shared query, schema, result, and vector state
 * - Uses local state for loading, errors, flash messages, filters, and pagination
 *
 * Main helpers:
 * @param makeBlockState - Creates a default query block
 * @param dedupeVideos - Removes duplicate video results by file name
 * @param mediaFrom - Maps retrieval response items into displayable media items
 * @param truncateJson - Truncates raw JSON for debug display
 * @param resetAll - Clears query blocks, results, filters, and scroll state
 *
 * Example:
 * <SearchCard />
 *
 * Notes:
 * - Multi-block queries are executed as temporal queries
 * - Single-block queries may be text, image, or emotion queries
 * - Some schemas disable unsupported modalities such as ASR or emotions
 * - Raw responses are shown in a collapsible debug section
 */

"use client";
import {appendLocalFeedbackPool, localDiscoveryFromBlock, executeLocalFeedbackSearch, feedbackErrorMessage, projectLocalFeedbackMedia, feedbackQueryKey, type LocalQuery} from "../lib/prakLocalFeedback.ts";
import {executeFederatedSearch, federatedQueryFromBlock, isFederatedBlock} from "../lib/prakFederated.ts";
import {blockModalities} from "../lib/blockModalities.ts";
import VlmReranking, {VlmRerankingToggle} from "./QueryBuilderComponents/VlmReranking.tsx";
import {defaultVlmReranking, rerankVlmCandidates, VLM_PROMPT_LIMIT} from "../lib/vlm.ts";
import {applyVisualDeduplication} from "../lib/visualDeduplication.ts";
import {emptyQueryFilters, enabledResourceFilters, recordingScopeCondition} from "../lib/queryFilters.ts";
import QueryScopeFilters from "./QueryBuilderComponents/QueryScopeFilters.tsx";
import type {IdentityField} from "../lib/personQuery.ts";
import {useEffect, useRef, useState} from "react";
import {type DropdownItem} from "./QueryBuilderComponents/Dropdown.tsx";
import "./QueryBuilderComponents/Dropdown.css";
import {type RadioOption} from "./QueryBuilderComponents/RadioGroup.tsx";
import ResultsGrid from "./Results/ResultsGrid.tsx";
import {answerExcerpt, selectQuestionResults} from "../lib/captionAnswers.ts";
import {groupResultsByVideo} from "./Results/groupResults.ts";
import {buildQueryBlock, buildTemporalQuery, buildSegmentMediaUrls, mediaNameFromPath, pickFilePath, type VitrivrRetrievable} from "../lib/vitrivr.ts";
import {isBayesianRefinementEnabled, type FrontendView} from "../config/frontendSettings.ts";
import type {FilterCondition} from "../lib/booleanFilters.ts";
import {fileToBase64} from "../lib/helpers.ts";
import {postRerankedQuery, retrieval} from "../vitirvr/api/client";
import "./Results/Results.css"
import Flash from "./QueryBuilderComponents/Flash.tsx";
import MediaTypeFilter from "./Results/MediaTypeFilter";
import QueryBlock from "./QueryBuilderComponents/QueryBlock";
import {useSearch} from "../state/SearchContext.tsx";
import "./SearchCard.css"
import "../styles/styles.css"
import {useFrontendSettings} from "../state/FrontendSettingsContext.tsx";
import {makeBlockState} from "../state/makeBlockState.ts";
import {enabledQueryModalities, type Modality} from "../config/queryModalities.ts";
import {interactionLogger} from "../logging/index.ts";
import {useLoggingEnabled} from "../logging/react.ts";


const PAGE_SIZE = 100;
const GROUP_PAGE_SIZE = 10;
const DEBUG = (import.meta.env.VITE_DEBUG ?? "").toString() === "1";
const RAW_TRUNCATE = 100_000;

type QueryType = Extract<BlockState['queryType'], string>;

const queryTypeItems =
    [
        {label: "Text", value: "text"},
        // {label: "Image", value: "image"}, TODO: add back in, as soon implemented!
    ] as const satisfies RadioOption<QueryType>[];

type MediaKind = "image" | "video" | "custom";

export type MediaItem = {
    searchRank?: number;
    videoRank?: number;
    score?: number;
    properties?: Record<string, string>;
    id: string;
    kind: MediaKind;
    rawType?: string;
    parentId?: string;
    mediaItemName?: string;
    name: string;
    url: string;
    videoUrl?: string;
    sourcePath?: string;
    thumbUrl?: string;
    start: number;
    end: number;
    clipVector?: number[];
};


type RetrievablesResponse = {
    retrievables?: Array<{
        id?: string;
        type?: string;
        score?: number;
        properties?: Record<string, string>;
        relationship?: {
            partOf?: {
                id?: string;
                type?: string;
                descriptors?: Record<string, unknown>;
            };
        };
        descriptors?: Record<string, unknown>;
    }>;
};

export type EmotionTarget = "face" | "sound" | "ocr";

export type BlockState = {
    id: string;
    modality: Modality;
    modalities?: Modality[];
    ocrText?: string;
    prakText?: string;
    vlmText?: string;
    captionSearch?: "question" | "keywords";
    asrText?: string;
    ocrMatch?: "fulltext" | "contains" | "exact";
    asrMatch?: "fulltext" | "contains" | "exact";
    personNames?: string[];
    personRanking?: boolean;
    mustContainPerson?: boolean;
    conditions?: FilterCondition;
    conditionMode?: "all" | "any";
    textMatch?: "fulltext" | "contains" | "exact";
    negatePrimary?: boolean;
    retrievableType?: string;
    personMode?: "all" | "any";
    identityField?: IdentityField;
    personMinConfidence?: number;
    emotion?: string;
    emotionTarget?: "face" | "sound" | "ocr";
    queryType: "text" | "image";
    textQuery: string;
    file: File | null;
};

const emotionItems: DropdownItem[] = [
    {value: "anger", label: "anger"},
    {value: "disgust", label: "disgust"},
    {value: "fear", label: "fear"},
    {value: "happy", label: "happy"},
    {value: "neutral", label: "neutral"},
    {value: "sad", label: "sad"},
    {value: "surprise", label: "surprise"},
];

function videoDedupeKey(item: MediaItem): string {
    if (item.kind !== "video") {
        return item.id;
    }
    return item.parentId ?? item.id;
}

function dedupeVideos(list: MediaItem[]): MediaItem[] {
    const seen = new Set<string>();
    const out: MediaItem[] = [];

    for (const it of list) {
        if (it.kind !== "video") {
            out.push(it);
            continue;
        }

        const key = videoDedupeKey(it);
        if (seen.has(key)) continue;

        seen.add(key);
        out.push(it);
    }

    return out;
}


function pickFloatArray(
    r: { descriptors?: Record<string, unknown> },
    key: string
): number[] | undefined {
    const v = r.descriptors?.[key];

    if (!Array.isArray(v)) return undefined;
    const out: number[] = [];
    for (const x of v) {
        if (typeof x !== "number" || !Number.isFinite(x)) return undefined;
        out.push(x);
    }
    return out;
}


function pickDescriptorScalar(r: { descriptors?: Record<string, unknown> }, key: string): number | undefined {
    const v = r.descriptors?.[key];

    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "bigint") return Number(v);
    if (typeof v === "string") {
        const s = v.trim();
        if (!s) return undefined;
        const n = Number(s);
        return Number.isFinite(n) ? n : undefined;
    }

    return undefined;
}

function nsToSecondsMaybe(x: number): number {
    return x / 1_000_000_000;
}

function debugLog(...args: any[]) {
    if (DEBUG) console.log("[SearchCard]", ...args);
}

function printVitrivrRequest(body: unknown) {
    try {
        const json = JSON.stringify(body, null, 2);
        console.log(
            "%c[Vitrivr Request]",
            "color: #4CAF50; font-weight: bold;"
        );
        console.log(json);
    } catch (e) {
        console.warn("[Vitrivr Request] failed to stringify", e, body);
    }
}


function truncateJson(x: unknown, limit = RAW_TRUNCATE): string {
    try {
        const s = JSON.stringify(x, null, 2);
        return s.length > limit ? s.slice(0, limit) + "\n…truncated…" : s;
    } catch (e) {
        return `<<failed to stringify: ${String(e)}>>`;
    }
}


function mapTypeToKind(t?: string): MediaKind {
    switch (t) {
        case "SOURCE:IMAGE":
            return "image";
        case "SEGMENT":
            return "video";
        default:
            return "custom";
    }
}

function mediaFrom(resp: RetrievablesResponse, view: FrontendView = "CASTLE"): MediaItem[] {
    const list = (resp.retrievables ?? []) as VitrivrRetrievable[];
    const out = list.map((r, idx) => {
        const id = r.id?.trim();
        if (!id) return null;

        const kind = mapTypeToKind(r.type);
        const startRaw = pickDescriptorScalar(r as any, "time.start") ?? 0;
        const endRaw = pickDescriptorScalar(r as any, "time.end") ?? 0;
        const start = nsToSecondsMaybe(startRaw);
        const end = nsToSecondsMaybe(endRaw);

        if (kind === "video") {
            const parent = r.relationship?.partOf;
            const parentId = parent?.id?.trim();

            const filePath = pickFilePath(r);
            const {url, videoUrl, thumbUrl} = buildSegmentMediaUrls(r, view);
            if (!url) {
                debugLog("drop: video segment without a playable stream or file URL", {
                    idx,
                    id,
                    type: r.type,
                    r,
                });
                return null;
            }

            const mediaItemName = mediaNameFromPath(filePath, view);

            return {
                id,
                score: r.score,
                properties: r.properties,
                parentId,
                kind,
                rawType: r.type,
                url,
                videoUrl,
                sourcePath: filePath,
                thumbUrl,
                start,
                end,
                name: mediaItemName ?? parentId,
                mediaItemName,
                clipVector: pickFloatArray(r as any, "clip.vector"),
            };
        }

        return {
            id,
            score: r.score,
            properties: r.properties,
            kind,
            rawType: r.type,
            url: "",
            start,
            end,
            name: "",
            clipVector: pickFloatArray(r as any, "clip.vector"),
        };
    });

    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-expect-error
    return out.filter((v): v is MediaItem => v !== null && (v.kind !== "video" || !!v.url));
}


export function SearchCard() {
    const {settings} = useFrontendSettings();
    const isVbs = settings.frontendView === "VBS";
    const vlmModel = settings.vlmReranking.model;
    const refinementEnabled = isBayesianRefinementEnabled(settings);
    const visualDeduplicationSettings = settings.visualDeduplication;
    const resourceFilters = enabledResourceFilters(settings.enabledResourceFilters, settings.frontendView);
    const {
        prakSession, setPrakSession, searchRequests,
        localFeedbackSession, setLocalFeedbackSession,
        schema, setSchema,
        blocks, setBlocks,
        queryFilters, setQueryFilters,
        visualDeduplicationEnabled, setVisualDeduplicationEnabled,
        vlmReranking, setVlmReranking,
        vlmCandidates, setVlmCandidates,
        resultView, setResultView,
        items, setItems,
        mediaFilter, setMediaFilter,
        raw, setRaw,
        setScrollY, scrollY, setVectorsById,
    } = useSearch();
    const isLocalFeedback = schema.toLowerCase() === "castle";
    const [visibleCount, setVisibleCount] = useState(resultView === "video" ? GROUP_PAGE_SIZE : PAGE_SIZE);
    const [showCaptions, setShowCaptions] = useState(false);
    const [includeSceneMatches, setIncludeSceneMatches] = useState(false);
    const resultLogRoot = useRef<HTMLDivElement>(null);
    const loggingEnabled = useLoggingEnabled();
    useEffect(() => {
        if (!loggingEnabled) return;
        // Read IDs, ranks and video times from the committed DOM. This captures the actual
        // filtered/grouped/paginated order without copying vectors or layout.
        const seconds = (value: string | undefined) => value !== undefined && value.trim() !== "" && Number.isFinite(Number(value))
            ? Number(value) : undefined;
        const rendered = [...resultLogRoot.current?.querySelectorAll<HTMLElement>(".sc-resultsGrid [data-log-result-id]") ?? []]
            .map(node => ({id: node.dataset.logResultId, mediaName: node.dataset.logMediaName,
                startSeconds: seconds(node.dataset.logStart), endSeconds: seconds(node.dataset.logEnd),
                frameRank: Number(node.dataset.logFrameRank) || undefined, videoRank: Number(node.dataset.logVideoRank) || undefined,
                positionInGroup: Number(node.dataset.logPosition) || undefined,
                groupPosition: Number(node.closest<HTMLElement>("[data-log-video-group-rank]")?.dataset.logVideoGroupRank) || undefined}));
        interactionLogger.snapshot("results.display", {view: resultView, visibleLimit: visibleCount, filters: mediaFilter, rendered});
    }, [items, mediaFilter, resultView, visibleCount, settings.frontendView, loggingEnabled]);

    useEffect(() => {
        if (scrollY > 0) {
            requestAnimationFrame(() => window.scrollTo(0, scrollY));
        }
    }, [scrollY]);

    function updateBlocks(recipe: (prev: BlockState[]) => BlockState[]) {
        setBlocks(prev => {
            const next = recipe(prev);
            return next.length === 0 ? [makeBlockState(schema, settings.enabledQueryTypes, settings.frontendView)] : next;
        });
    }

    const [flash, setFlash] = useState<{ show: boolean; message: string }>({show: false, message: ""});
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [rerankProgress, setRerankProgress] = useState<{completed: number; total: number} | null>(null);
    const rerankRequest = useRef<AbortController | null>(null);
    useEffect(() => {
        setRerankProgress(null);
        return () => {
            rerankRequest.current?.abort();
            rerankRequest.current = null;
        };
    }, [schema, isVbs, vlmModel, vlmReranking.enabled]);
    const cancelReranking = () => {
        rerankRequest.current?.abort();
        rerankRequest.current = null;
        setRerankProgress(null);
    };
    const rememberVlmCandidates = (response: RetrievablesResponse) => {
        setVlmCandidates(isVbs ? {schema, ids: [...new Set((response.retrievables ?? []).flatMap(row => {
            const id = row.id?.trim();
            return id ? [id] : [];
        }))]} : null);
    };
    const candidateIds = isVbs && vlmCandidates?.schema === schema ? vlmCandidates.ids : [];
    const [filterOpen, setFilterOpen] = useState(false);
    const isPrak = !isLocalFeedback && blocks.length === 1 && isFederatedBlock(blocks[0]);
    useEffect(() => () => searchRequests.invalidate(), [searchRequests]);
    useEffect(() => {
        searchRequests.invalidate();
        setLoading(false);
        setPrakSession(previous => previous?.schema === schema ? previous : null);
        setLocalFeedbackSession(previous => previous?.schema === schema ? previous : null);
    }, [schema, searchRequests, setPrakSession, setLocalFeedbackSession]);
    const modalityOptions = enabledQueryModalities(schema, settings.enabledQueryTypes, settings.frontendView)
        .filter(option => blocks.length === 1 || option.value !== "prak");

    const queryKey = feedbackQueryKey({schema, frontendView: settings.frontendView, blocks, queryFilters, vlmModel, enabledQueryTypes: settings.enabledQueryTypes,
        enabledResourceFilters: settings.enabledResourceFilters, personNames: settings.personNames,
        visualDeduplication: settings.visualDeduplication, bayesianRefinementEnabled: refinementEnabled});
    const latestQueryKey = useRef(queryKey);
    latestQueryKey.current = queryKey;
    const priorQueryKey = useRef(queryKey);
    const submittedQueryKey = useRef(queryKey);
    const beginSearch = () => {
        cancelReranking();
        submittedQueryKey.current = queryKey;
        return searchRequests.begin();
    };
    const isCurrentSearch = (generation: number) => searchRequests.isCurrent(generation) && submittedQueryKey.current === latestQueryKey.current;
    useEffect(() => {
        if (priorQueryKey.current !== queryKey ||
            (localFeedbackSession?.queryKey !== undefined && localFeedbackSession.queryKey !== queryKey) ||
            (prakSession?.queryKey !== undefined && prakSession.queryKey !== queryKey)) {
            searchRequests.invalidate(); setLocalFeedbackSession(null); setPrakSession(null);
            setLoading(false); setError(null);
        }
        priorQueryKey.current = queryKey;
    }, [queryKey, localFeedbackSession, prakSession, searchRequests, setLocalFeedbackSession, setPrakSession]);

    const counts = {
        image: items.filter(i => i.kind === "image").length,
        video: items.filter(i => i.kind === "video").length,
        custom: items.filter(i => i.kind === "custom").length,
    };

    useEffect(() => {
        try {
            const stored = window.localStorage.getItem("vitrivr_schema");
            if (stored) {
                setSchema(stored);
            }
        } catch {
            // ignore
        }
    }, []);

    // Assign ranks before filtering/grouping so badges always refer to the original result order.
    const originalVideoRanks = new Map<string, number>();
    for (const item of items) {
        const key = item.parentId || item.mediaItemName || item.id;
        if (!originalVideoRanks.has(key)) originalVideoRanks.set(key, originalVideoRanks.size + 1);
    }
    let filteredItems: MediaItem[] = items.map((item, index) => ({...item, searchRank: item.searchRank ?? index + 1,
        videoRank: item.videoRank ?? originalVideoRanks.get(item.parentId || item.mediaItemName || item.id)}))
        .filter(i => mediaFilter[i.kind]);

    const sceneCount = filteredItems.length;
    const questionSelection = selectQuestionResults(filteredItems, includeSceneMatches);
    filteredItems = questionSelection.visible;
    if (mediaFilter.uniqueVideos && resultView === "ranked") {
        filteredItems = dedupeVideos(filteredItems);
    }
    const resultGroups = resultView === "video" ? groupResultsByVideo(filteredItems, settings.frontendView) : [];
    const navigationCount = resultView === "video" ? resultGroups.length : filteredItems.length;
    const pageSize = resultView === "video" ? GROUP_PAGE_SIZE : PAGE_SIZE;
    const addBlock = () =>
        updateBlocks(prev => [...prev, makeBlockState(schema, settings.enabledQueryTypes, settings.frontendView)]);
    const removeBlock = (id: string) =>
        updateBlocks(prev => prev.filter(b => b.id !== id));
    const patchBlock = (id: string, patch: Partial<BlockState>) =>
        updateBlocks(prev => prev.map(b => (b.id === id ? {...b, ...patch} : b)));

    const resetAll = () => {
        searchRequests.invalidate();
        cancelReranking();
        setVlmCandidates(null);
        setPrakSession(null);
        setLocalFeedbackSession(null);
        setVisibleCount(pageSize);
        setLoading(false);
        setError(null);
        setFlash({show: false, message: ""});
        setFilterOpen(false);
        setItems([]);
        setRaw("");
        setVectorsById({}); // not sure if keep this

        setBlocks([makeBlockState(schema, settings.enabledQueryTypes, settings.frontendView)]);
        setQueryFilters(emptyQueryFilters());
        setVlmReranking(defaultVlmReranking());
        setVisualDeduplicationEnabled(visualDeduplicationSettings.enabled);

        setScrollY(0);
        window.scrollTo(0, 0);
    };


    const onSearchRef = useRef<() => void>(() => {});
    onSearchRef.current = () => {void onSearch();};
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.defaultPrevented || e.repeat || e.isComposing || document.querySelector('[role="dialog"], dialog[open]')) return;
            if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.code === "KeyV" || e.key.toLowerCase() === "v")) {
                const target = e.target instanceof HTMLElement ? e.target : document.activeElement;
                if (target instanceof HTMLElement && (target.isContentEditable
                    || target.closest('input, textarea, select, [role="textbox"], [role="combobox"]'))) return;
                if (filterOpen) return;

                e.preventDefault();
                const view = resultView === "video" ? "ranked" : "video";
                setResultView(view);
                setVisibleCount(view === "video" ? GROUP_PAGE_SIZE : PAGE_SIZE);
                return;
            }
            if (!(e.ctrlKey || e.metaKey) || e.key !== "Enter" || e.altKey || e.shiftKey) return;
            if (loading || filterOpen || (!isPrak && modalityOptions.length === 0)) return;

            e.preventDefault();
            onSearchRef.current();
        };

        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [loading, filterOpen, isPrak, modalityOptions.length, resultView, setResultView]);

    const runPrak = async (refine: boolean) => {
        const previous = prakSession;
        if (refine && (!refinementEnabled || !previous || previous.queryKey !== queryKey || previous.schema !== schema || !previous.selectedIds.length || !previous.prakCandidates || !previous.fusionState)) return;
        const generation = beginSearch();
        // A fresh text search never reuses another search's feedback state.
        if (!refine) setPrakSession(null);
        setLoading(true);
        setError(null);
        setFlash({show: false, message: ""});
        try {
            const request = refine ? previous!.request : federatedQueryFromBlock(blocks[0]);
            const result = await executeFederatedSearch({request, previous: refine ? previous! : undefined,
                isCurrent: () => isCurrentSearch(generation),
                execute: async request => {
                    printVitrivrRequest(request);
                    // @ts-expect-error Generated operator inputs omit named references.
                    return retrieval.postExecuteQuery(schema, request);
                },
            });
            if (!result || !isCurrentSearch(generation)) return;
            const media = mediaFrom(result.response, settings.frontendView);
            if (result.response.retrievables.length && media.length !== result.response.retrievables.length) {
                throw new Error("PraK results are missing local playback metadata. Previous results were kept.");
            }
            setItems(media);
            rememberVlmCandidates(result.response);
            setRaw(truncateJson(result.response));
            setVisibleCount(pageSize);
            setPrakSession({schema, queryKey, request, prakCandidates: result.prakCandidates, fusionState: result.fusionState,
                eligibleIds: result.eligibleIds, selectedIds: [], ranking: result.ranking});
            if (!media.length) setFlash({show: true, message: "No results found for this query."});
        } catch (err) {
            if (isCurrentSearch(generation)) {
                // Restore the prior search as a unit when a new search fails too.
                if (!refine) setPrakSession(previous?.schema === schema ? previous : null);
                setError(err instanceof Error ? err.message : String(err));
            }
        } finally {
            if (isCurrentSearch(generation)) setLoading(false);
        }
    };
    const runLocalFeedback = async (refine: boolean) => {
        const previous = localFeedbackSession;
        const previousPrak = prakSession;
        if (refine && (!refinementEnabled || !previous || previous.queryKey !== queryKey || previous.schema !== schema || !previous.localState || !previous.selectedIds.length)) return;
        const generation = beginSearch();
        if (!refine) { setLocalFeedbackSession(null); setPrakSession(null); }
        setLoading(true); setError(null); setFlash({show: false, message: ""});
        try {
            // Refinement builds ONLY the feedback factory. No native retrieval is parsed again.
            const request = refine ? undefined : appendLocalFeedbackPool(applyVisualDeduplication(
                blocks.length === 1 ? localDiscoveryFromBlock(blocks[0], recordingScopeCondition(queryFilters, resourceFilters))
                    : buildTemporalQuery(blocks, recordingScopeCondition(queryFilters, resourceFilters)) as LocalQuery,
                visualDeduplicationEnabled, settings.visualDeduplication), refinementEnabled);
            const result = await executeLocalFeedbackSearch({request, previous: refine ? previous! : undefined, requestHasDisplayMetadata: blocks.length > 1, refinementEnabled: refinementEnabled,
                isCurrent: () => isCurrentSearch(generation),
                execute: async query => {
                    printVitrivrRequest(query);
                    // @ts-expect-error Generated operator inputs omit named references.
                    return retrieval.postExecuteQuery(schema, query);
                },
            });
            if (!result || !isCurrentSearch(generation)) return;
            const media = refine ? projectLocalFeedbackMedia(result.response, items) : mediaFrom(result.response, settings.frontendView);
            if (media.length !== result.response.retrievables.length) throw new Error("Local results are missing playback metadata. Previous results were kept.");
            setItems(media); setRaw(truncateJson(result.response)); setVisibleCount(pageSize);
            rememberVlmCandidates(result.response);
            setLocalFeedbackSession(refinementEnabled ? {schema, queryKey, localState: result.localState, eligibleIds: result.eligibleIds,
                resultIds: result.resultIds, selectedIds: [], ranking: result.ranking} : null);
            setPrakSession(null);
            if (!media.length) setFlash({show: true, message: "No results found for this query."});
        } catch (error) {
            if (isCurrentSearch(generation)) {
                if (!refine) { setLocalFeedbackSession(previous?.schema === schema ? previous : null); setPrakSession(previousPrak?.schema === schema ? previousPrak : null); }
                setError(feedbackErrorMessage(error));
            }
        } finally { if (isCurrentSearch(generation)) setLoading(false); }
    };
    const localFeedbackResults = refinementEnabled && localFeedbackSession?.schema === schema && localFeedbackSession.queryKey === queryKey;
    const activeFeedbackSession = !refinementEnabled ? null : localFeedbackResults ? localFeedbackSession : prakSession?.schema === schema && prakSession.queryKey === queryKey ? prakSession : null;
    const feedbackReady = localFeedbackResults ? !!localFeedbackSession.localState : !!prakSession?.prakCandidates && !!prakSession?.fusionState;
    const toggleRelevant = (id: string) => {
        if (loading || !refinementEnabled) return;
        if (localFeedbackResults) setLocalFeedbackSession(previous => {
            if (!previous?.eligibleIds.includes(id)) return previous;
            return {...previous, selectedIds: previous.selectedIds.includes(id) ? previous.selectedIds.filter(value => value !== id) : [...previous.selectedIds, id]};
        });
        else setPrakSession(previous => {
            if (!previous?.eligibleIds.includes(id)) return previous;
            return {...previous, selectedIds: previous.selectedIds.includes(id) ? previous.selectedIds.filter(value => value !== id) : [...previous.selectedIds, id]};
        });
    };
    const feedback = activeFeedbackSession ? {
        mode: localFeedbackResults ? "local" as const : "federated" as const,
        eligibleIds: activeFeedbackSession.eligibleIds, selectedIds: activeFeedbackSession.selectedIds,
        onToggle: toggleRelevant, disabled: loading || !feedbackReady,
    } : undefined;
    const onSearch = async () => {
        if (blocks.some(block => !blockModalities(block).length || blockModalities(block).some(mode => !modalityOptions.some(option => option.value === mode)))) {
            setFlash({show: true, message: "Select a query type enabled in the frontend settings and supported by this schema."});
            return;
        }
        if (isLocalFeedback) return runLocalFeedback(false);
        if (isPrak) return runPrak(false);
        setVisibleCount(pageSize);
        const upperSchema = (schema ?? "").toUpperCase();
        const restrict = upperSchema === "LHE" || upperSchema === "MVK";

        if (restrict) {
            for (const b of blocks) {
                if (blockModalities(b).includes("emotions") || blockModalities(b).includes("asr")) {
                    setFlash({show: true, message: `Schema ${upperSchema} does not support Emotions or ASR queries.`});
                    return;
                }
            }
        }


        const generation = beginSearch();
        setPrakSession(null);
        setLocalFeedbackSession(null);
        try {
            setLoading(true);
            setError(null);
            let body;
            const scope = recordingScopeCondition(queryFilters, resourceFilters);
            if (blocks.length === 1) {
                const block = blocks[0];
                if (block.queryType === "image" && !block.file) throw new Error("Please attach an image.");
                body = buildQueryBlock(block.queryType === "image" ? {...block, textQuery: await fileToBase64(block.file)} : block, scope, vlmModel);
            } else body = buildTemporalQuery(blocks, scope, vlmModel);
            if (!isCurrentSearch(generation)) return;
            const request = applyVisualDeduplication(body, visualDeduplicationEnabled, settings.visualDeduplication);
            setItems([]);
            setVlmCandidates(null);
            setRaw("");
            setFlash({show: false, message: ""});
            printVitrivrRequest(request);
            // @ts-expect-error Generated operator inputs omit named references.
            const resp = await retrieval.postExecuteQuery(schema, request);

            if (!isCurrentSearch(generation)) return;
            const pretty = truncateJson(resp);
            setRaw(pretty);

            debugLog("query response (truncated)", pretty);

            const media = mediaFrom(resp as RetrievablesResponse, settings.frontendView);
            const rawCount =
                (resp as RetrievablesResponse)?.retrievables?.length ?? 0;

            if (rawCount === 0) {
                setFlash({
                    show: true,
                    message: "No results found for this query.",
                });
            } else if (media.length === 0) {
                setFlash({
                    show: true,
                    message: "Results were found, but none could be displayed.",
                });
            }

            console.log(`[Search] got ${media.length} results`);

            setVectorsById((prev) => {
                const next = {...prev};
                for (const m of media) {
                    if (m.clipVector && m.clipVector.length > 0) {
                        next[m.id] = m.clipVector;
                    }
                }
                return next;
            });

            setItems(media);
            rememberVlmCandidates(resp);
            console.log(media.at(-1)?.id) // this is the wrong id, we need the parent id
            setLoading(false);
        } catch (err) {
            if (!isCurrentSearch(generation)) return;
            console.log(String(err))
            setError(feedbackErrorMessage(err));
        } finally {
            if (isCurrentSearch(generation)) setLoading(false);
        }
    };
    const onRerank = async (count: number) => {
        const text = vlmReranking.prompt.trim();
        if (!vlmReranking.enabled || loading || rerankRequest.current || !candidateIds.length || !text || text.length > VLM_PROMPT_LIMIT) return;
        const request = new AbortController();
        const selectedIds = candidateIds.slice(0, count);
        rerankRequest.current = request;
        setRerankProgress({completed: 0, total: selectedIds.length});
        setError(null);
        try {
            const rankedIds = await rerankVlmCandidates(selectedIds, vlmModel, text,
                body => postRerankedQuery(schema, body, request.signal), request.signal,
                completed => setRerankProgress({completed, total: selectedIds.length}), vlmReranking.source);
            if (request.signal.aborted) return;
            const orderedIds = [...rankedIds, ...candidateIds.slice(selectedIds.length)];
            const positions = new Map(orderedIds.map((id, index) => [id, index]));
            setItems(previous => [...previous]
                .sort((a, b) => (positions.get(a.id) ?? orderedIds.length) - (positions.get(b.id) ?? orderedIds.length))
                .map(item => ({...item, searchRank: undefined, videoRank: undefined})));
        } catch (err) {
            if (!request.signal.aborted) setError(`VLM reranking failed. ${feedbackErrorMessage(err)}`);
            request.abort();
        } finally {
            if (rerankRequest.current === request) {
                rerankRequest.current = null;
                setRerankProgress(null);
            }
        }
    };
    const beforeNavigate = () => setScrollY(window.scrollY);

    return (
        <div className="sc-search" ref={resultLogRoot} data-log-area="search">
            <div className="sc-page">
                <div className="sc-workspace">
                    <section className="panel sc-queryPanel" aria-label="Query Builder" data-log-area="query-builder">
                        <div className="panel__head row-between">
                            <h2 className="panel__title">Query Builder</h2>
                            <span className="sc-count">{blocks.length} block{blocks.length === 1 ? "" : "s"}</span>
                        </div>
                        <div className="panel__body stack">
                            {!isPrak && <>
                            <QueryScopeFilters value={queryFilters} onChange={setQueryFilters}
                                deduplication={{enabled: visualDeduplicationEnabled, onChange: setVisualDeduplicationEnabled, disabled: loading,
                                    description: `Similarity ≥ ${visualDeduplicationSettings.similarityThreshold}, ${visualDeduplicationSettings.timeWindowSeconds}s window; up to ${visualDeduplicationSettings.limit} results.`}}/>
                            </>}
                            <div className="sc-blockGrid">
                                {blocks.map((b) => (
                                    <QueryBlock
                                        key={b.id}
                                        block={b}
                                        onChange={(patch) => patchBlock(b.id, patch)}
                                        onRemove={blocks.length > 1 ? () => removeBlock(b.id) : undefined}
                                        modalityOptions={modalityOptions}
                                        queryTypeItems={queryTypeItems}
                                        emotionItems={emotionItems}
                                        schema={schema}
                                        localFeedback={isLocalFeedback && blocks.length === 1}
                                    />
                                ))}
                            </div>

                            <Flash
                                show={flash.show}
                                kind="error"
                                onClose={() => setFlash({show: false, message: ""})}
                            >
                                {flash.message}
                            </Flash>

                            <div className="stack sc-queryActions">
                                {!isPrak && !blocks.some(isFederatedBlock) && <button className="btn sc-addBlock" type="button" data-log-action="query.add_temporal_block" disabled={modalityOptions.length === 0} onClick={addBlock}>+ Add temporal block</button>}
                                <button className="btn btn-primary" data-log-action="query.submit" disabled={loading || (!isPrak && modalityOptions.length === 0)} onClick={onSearch}>
                                    <span>{loading ? "Searching…" : "Search"}</span>
                                    <span className="sc-shortcut">Ctrl / ⌘ ↵</span>
                                </button>
                                <button className="btn sc-reset" type="button" data-log-action="query.reset" onClick={resetAll}
                                    disabled={loading && items.length === 0 && raw === ""}>Reset</button>
                            </div>
                        </div>
                    </section>

                    <section className="panel sc-resultsPanel" aria-label="Results" aria-busy={loading}>
                            <div className="panel__head row-between">
                                <div className="stack-xs">
                                    <h2 className="panel__title">Results <span className="sc-resultCount" role="status">{filteredItems.length}{filteredItems.length !== items.length ? ` of ${items.length}` : ""} results</span></h2>
                                </div>

                                <div className="sc-resultsControls">
                                    {isVbs && <VlmRerankingToggle value={vlmReranking} onChange={setVlmReranking}/>}
                                    {activeFeedbackSession && <div className="sc-feedbackActions">
                                        <span role="status">{activeFeedbackSession.selectedIds.length} relevant{activeFeedbackSession.ranking === "bayes" ? " · Bayesian ranking" : ""}</span>
                                        <button className="btn btn-primary" type="button" disabled={loading || !activeFeedbackSession.selectedIds.length || !feedbackReady}
                                            onClick={() => void (localFeedbackResults ? runLocalFeedback(true) : runPrak(true))}>{loading ? "Searching…" : "Refine results"}</button>
                                        {!!activeFeedbackSession.selectedIds.length && <button className="btn" type="button" disabled={loading} onClick={() => {
                                            if (localFeedbackResults) setLocalFeedbackSession(previous => previous ? {...previous, selectedIds: []} : previous);
                                            else setPrakSession(previous => previous ? {...previous, selectedIds: []} : previous);
                                        }}>Clear selection</button>}
                                    </div>}
                                    <label className="sc-viewSelect sc-picker">
                                        View
                                        <select value={resultView} title="Option / Alt + V outside text fields" aria-keyshortcuts="Alt+V" onChange={(event) => {
                                            const view = event.target.value === "video" ? "video" : "ranked";
                                            setResultView(view);
                                            setVisibleCount(view === "video" ? GROUP_PAGE_SIZE : PAGE_SIZE);
                                        }}>
                                            <option value="ranked">{isVbs ? "Ranked" : "Original order"}</option>
                                            <option value="video">By video</option>
                                        </select>
                                    </label>
                                <div style={{position: "relative"}}>
                                    <button
                                        type="button"
                                        onClick={() => setFilterOpen((v) => !v)}
                                        aria-haspopup="dialog"
                                        aria-expanded={filterOpen}
                                        className="btn"
                                    >
                                        Filter{(mediaFilter.image && mediaFilter.video && mediaFilter.custom && !mediaFilter.uniqueVideos) ? "" : " •"}
                                    </button>

                                    <MediaTypeFilter
                                        open={filterOpen}
                                        value={mediaFilter}
                                        counts={counts}
                                        grouped={resultView === "video"}
                                        onChange={setMediaFilter}
                                        onClose={() => setFilterOpen(false)}
                                    />
                                </div>
                                </div>

                            </div>

                            <div className="panel__body stack">
                                {isVbs && <VlmReranking value={vlmReranking} onChange={setVlmReranking} candidateCount={candidateIds.length}
                                    disabled={loading} progress={rerankProgress} onRerank={onRerank}/>}
                                {(questionSelection.hasCaptions || questionSelection.questionResults) && <div className="sc-questionBar">
                                    {questionSelection.sharedQuestion && <strong>{questionSelection.sharedQuestion}</strong>}
                                    {questionSelection.hasCaptions && <label><input type="checkbox" checked={showCaptions}
                                        onChange={event => setShowCaptions(event.target.checked)}/> Full captions</label>}
                                    {questionSelection.questionResults && questionSelection.answerCount > 0 && questionSelection.answerCount < sceneCount &&
                                        <label><input type="checkbox" checked={includeSceneMatches}
                                            onChange={event => setIncludeSceneMatches(event.target.checked)}/> Include {sceneCount - questionSelection.answerCount} scene matches</label>}
                                    {questionSelection.sharedEvidence && <p className="sc-sharedEvidence">
                                        <strong>Evidence · {questionSelection.sharedEvidence.name}</strong>
                                        {showCaptions ? questionSelection.sharedEvidence.caption :
                                            answerExcerpt(questionSelection.sharedEvidence.caption, questionSelection.sharedEvidence.answer)}
                                    </p>}
                                    {questionSelection.questionResults && questionSelection.answerCount === 0 &&
                                        <small role="status">Matching scenes found. The captions didn’t establish an answer.</small>}
                                </div>}
                                {localFeedbackResults && <p className="sc-personHint">Mark relevant results from any source, then refine with Bayes. The first refinement maps the complete result pool to PraK frames. Unmapped results remain at the end with an explanation.</p>}
                                {!localFeedbackResults && activeFeedbackSession && <p className="sc-personHint">Only results with PraK evidence can be marked relevant. Local-only OCR/ASR results cannot influence PraK feedback yet. Refinement updates the visual ranking and keeps the local text rankings frozen.</p>}
                                {error && <div className="alert alert--error">{error}</div>}

                                {filteredItems.length === 0 && (
                                    <div className="sc-empty" role="status">
                                        <span className="sc-emptyIcon" aria-hidden="true">⌕</span>
                                        <h3>{loading ? "Searching your collection…" : items.length ? "No matching media" : raw ? "No results found" : "Explore your collection"}</h3>
                                        <p>{loading ? "Results will appear here when your search is ready." : items.length ? "Adjust the media filters to see more results." : "Choose a schema and modality, then enter a query to find matching media."}</p>
                                    </div>
                                )}
                                {resultView === "video" ? (
                                    <div className="sc-videoGroups">
                                        {resultGroups.slice(0, visibleCount).map((group, index) => (
                                            <section className="sc-videoGroup" key={group.key} aria-label={group.label} data-log-video-group-rank={index + 1}>
                                                <div className="sc-videoGroupHeading">
                                                    <h3 title={group.label}>{group.label}</h3>
                                                    <span>{group.items.length} match{group.items.length === 1 ? "" : "es"}</span>
                                                </div>
                                                <ResultsGrid sharedEvidence={Boolean(questionSelection.sharedEvidence)} showCaptions={showCaptions} sharedQuestion={questionSelection.sharedQuestion} items={group.items} beforeNavigate={beforeNavigate} feedback={feedback}/>
                                            </section>
                                        ))}
                                    </div>
                                ) : <ResultsGrid sharedEvidence={Boolean(questionSelection.sharedEvidence)} showCaptions={showCaptions} sharedQuestion={questionSelection.sharedQuestion} items={filteredItems.slice(0, visibleCount)} beforeNavigate={beforeNavigate} feedback={feedback}/>}

                                {navigationCount > visibleCount && (
                                    <div className="row" style={{justifyContent: "center"}}>
                                        <button className="btn" onClick={() => setVisibleCount((v) => v + pageSize)}>
                                            Show more
                                        </button>
                                    </div>
                                )}

                                {navigationCount > pageSize && (
                                    <div className="row" style={{justifyContent: "center"}}>
                                        {navigationCount > visibleCount && (
                                            <button className="btn btn-ghost"
                                                    onClick={() => setVisibleCount(navigationCount)}>
                                                Show all
                                            </button>
                                        )}
                                        {visibleCount > pageSize && (
                                            <button className="btn btn-ghost"
                                                    onClick={() => setVisibleCount(pageSize)}>
                                                Show less
                                            </button>
                                        )}
                                    </div>
                                )}

                                {raw && (
                                    <details className="sc-raw">
                                        <summary>Raw response</summary>
                                        <pre>{raw}</pre>
                                    </details>
                                )}
                            </div>
                        </section>
                </div>
            </div>
        </div>
    );
}
