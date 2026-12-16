import {useMemo, useState, type FormEvent, type ReactNode} from "react";
import {useInteractionSnapshot} from "../logging/react.ts";
import {defaultFrontendSettings, normalizeFrontendSettings, type FrontendSettings, type FrontendView} from "../config/frontendSettings.ts";
import {isVbsSearchModality, queryTypeOptions} from "../config/queryModalities.ts";
import {useFrontendSettings} from "../state/FrontendSettingsContext.tsx";
import {useSearch} from "../state/SearchContext.tsx";
import {activeQueryFilters, enabledResourceFilters} from "../lib/queryFilters.ts";
import {selectedPersonNames} from "../lib/personQuery.ts";
import {vlmModelOptions, type VlmRerankingPreferences} from "../lib/vlm.ts";
import LoggingPanel from "../logging/LoggingPanel.tsx";
import {formatDresName, normalizeDresNaming} from "../dres/naming.ts";
import "./FrontendSettingsPanel.css";

type Choice = {value: string; label: string};
const resourceOptions: Choice[] = [{value: "day", label: "Day"}, {value: "sourceType", label: "Camera type"}, {value: "source", label: "Recording source"}];
const listOptions = [
    {key: "personNames", label: "Recognized people"},
    {key: "recordingDays", label: "Recording days"},
    {key: "sourcePersons", label: "Person cameras"},
    {key: "sourceLocations", label: "Room cameras"},
] as const;
const numericOptions = [
    {key: "similarityThreshold", label: "Similarity threshold", min: 0, max: 1, step: "any"},
    {key: "timeWindowSeconds", label: "Time window (seconds)", min: 0, step: "any"},
    {key: "candidateLimit", label: "Candidate limit", min: 1, step: "1"},
    {key: "limit", label: "Deduplicated result limit", min: 1, step: "1"},
] as const;

function Choices({label, options, value, onChange, disabledValues = []}: {label: string; options: readonly Choice[]; value: string[]; onChange: (value: string[]) => void; disabledValues?: string[]}) {
    const ordered = [...value.map(selected => options.find(option => option.value === selected)).filter((option): option is Choice => Boolean(option)),
        ...options.filter(option => !value.includes(option.value))];
    const move = (index: number, offset: number) => {
        const next = [...value];
        [next[index], next[index + offset]] = [next[index + offset], next[index]];
        onChange(next);
    };
    return <fieldset className="fs-choices">
        <legend>{label}</legend>
        {ordered.map(option => {
            const index = value.indexOf(option.value);
            const disabled = disabledValues.includes(option.value);
            return <div className={`fs-choice${disabled ? " is-disabled" : ""}`} key={option.value}>
                <label><input type="checkbox" checked={!disabled && index >= 0} disabled={disabled} onChange={event => onChange(event.target.checked ? [...value, option.value] : value.filter(item => item !== option.value))}/>{option.label}</label>
                {!disabled && index >= 0 && <div className="fs-order">
                    <button type="button" disabled={index === 0} onClick={() => move(index, -1)} aria-label={`Move ${option.label} earlier`}>↑</button>
                    <button type="button" disabled={index === value.length - 1} onClick={() => move(index, 1)} aria-label={`Move ${option.label} later`}>↓</button>
                </div>}
            </div>;
        })}
    </fieldset>;
}

export default function FrontendSettingsPanel({onClose, schemaSelector}: {onClose: () => void; schemaSelector?: ReactNode}) {
    const {settings, saveSettings} = useFrontendSettings();
    const {setQueryFilters, setBlocks} = useSearch();
    const [base, setBase] = useState(settings);
    const [frontendView, setFrontendView] = useState<FrontendView>(settings.frontendView);
    const [dresNaming, setDresNaming] = useState(settings.dresNaming);
    const namingExample = useMemo(() => {
        try {
            return formatDresName(normalizeDresNaming(dresNaming[frontendView], frontendView),
                {day: "1", camera: "Allie", hour: "08", stem: frontendView === "CASTLE" ? "Day_1_Allie_08" : "example_video"});
        } catch (err) { return err instanceof Error ? err.message : String(err); }
    }, [dresNaming, frontendView]);
    const [bayesianRefinement, setBayesianRefinement] = useState(settings.bayesianRefinementEnabled);
    const [revision, setRevision] = useState(0);
    const [queryTypes, setQueryTypes] = useState(settings.enabledQueryTypes);
    const [resourceFilters, setResourceFilters] = useState(settings.enabledResourceFilters);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    useInteractionSnapshot("settings.draft", useMemo(() => ({base, frontendView, dresNaming, bayesianRefinement, queryTypes, resourceFilters}),
        [base, frontendView, dresNaming, bayesianRefinement, queryTypes, resourceFilters]));
    const save = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const draft: FrontendSettings = {...base, frontendView, dresNaming, bayesianRefinementEnabled: bayesianRefinement, enabledQueryTypes: queryTypes, enabledResourceFilters: resourceFilters,
            vlmReranking: frontendView === "VBS" ? {model: String(data.get("vlmModel")) as VlmRerankingPreferences["model"], candidateLimit: Number(data.get("vlmCandidateLimit"))} : base.vlmReranking,
            visualDeduplication: {...base.visualDeduplication, enabled: data.has("dedupEnabled"), field: String(data.get("dedupField") ?? "")}};
        for (const {key} of listOptions) if (data.has(key)) draft[key] = String(data.get(key) ?? "").split(/[\n,]/).map(value => value.trim()).filter(Boolean);
        for (const {key} of numericOptions) draft.visualDeduplication[key] = Number(data.get(key));
        try {
            const next = normalizeFrontendSettings(draft);
            const persisted = saveSettings(next);
            setQueryFilters(previous => {
                const active = activeQueryFilters(previous, enabledResourceFilters(next.enabledResourceFilters, next.frontendView));
                if (!next.recordingDays.includes(active.day)) active.day = "";
                const sources = active.sourceType === "person" ? next.sourcePersons : active.sourceType === "room" ? next.sourceLocations : [...next.sourcePersons, ...next.sourceLocations];
                if (!sources.includes(active.source)) active.source = "";
                return active;
            });
            setBlocks(previous => previous.map(block => ({...block,
                personNames: selectedPersonNames(block).filter(name => next.personNames.includes(name)),
                textQuery: !block.modalities && block.modality === "person" ? "" : block.textQuery})));
            setError("");
            if (persisted) onClose();
            else setNotice("Settings applied for this session. Browser storage is unavailable, so they cannot be saved for your next visit.");
        } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    };
    const restore = () => {
        const defaults = defaultFrontendSettings();
        setFrontendView(defaults.frontendView);
        setDresNaming(defaults.dresNaming);
        setBase(defaults);
        setBayesianRefinement(defaults.bayesianRefinementEnabled);
        setQueryTypes(defaults.enabledQueryTypes);
        setResourceFilters(defaults.enabledResourceFilters);
        setRevision(value => value + 1);
        setError("");
        setNotice("Project defaults loaded. Save changes to apply them.");
    };
    return <form key={revision} className="fs-form" data-log-area="settings" onSubmit={save}>
        <fieldset className="fs-viewSelector">
            <legend>Frontend view</legend>
            <div className="fs-viewOptions">
                {(["CASTLE", "VBS"] as const).map(view => <label key={view} className={`fs-viewOption${frontendView === view ? " is-selected" : ""}`}>
                    <input type="radio" name="frontendView" value={view} checked={frontendView === view} onChange={() => setFrontendView(view)}/>
                    <span className="fs-viewName">{view}</span>
                    <span className="fs-viewDescription">{view === "CASTLE" ? "Synchronized viewpoints and consecutive recordings" : "Individual videos and nearest neighbors"}</span>
                </label>)}
            </div>
        </fieldset>
        {schemaSelector}
        <details className="fs-section" open>
            <summary>DRES video naming — {frontendView}</summary>
            <p className="fs-note">Saved separately for CASTLE and VBS. Applies to video submissions from results and the video page.</p>
            <div className="fs-grid">
                <label className="fs-field">Prefix
                    <input value={dresNaming[frontendView].prefix} placeholder="None (or mp4s/)" onChange={event => setDresNaming(previous => ({...previous, [frontendView]: {...previous[frontendView], prefix: event.target.value}}))}/>
                </label>
                <label className="fs-field">Filename pattern
                    <input required value={dresNaming[frontendView].pattern} onChange={event => setDresNaming(previous => ({...previous, [frontendView]: {...previous[frontendView], pattern: event.target.value}}))}/>
                </label>
                <label className="fs-field">Extension
                    <input value={dresNaming[frontendView].extension} placeholder="None (or mp4, webm.mp4)" onChange={event => setDresNaming(previous => ({...previous, [frontendView]: {...previous[frontendView], extension: event.target.value}}))}/>
                </label>
            </div>
            <p className="fs-note">{frontendView === "CASTLE"
                ? "Placeholders: {day} (1), {camera} (Allie), {hour} (08), {stem} (Day_1_Allie_08)."
                : "Placeholder: {stem} (the filename without its extension)."} Prefixes are added exactly as entered; include a trailing / for folders. Leave extension empty for no extension.</p>
            <p className="fs-note">Example: <code>{namingExample}</code></p>
        </details>
        {/*<p className="fs-note">{frontendView === "VBS" ? "PraK retrieval and Bayesian refinement are disabled in VBS. " : ""}Preferences are saved in this browser. The backend schema is selected separately above.</p>*/}
        <details className="fs-section" open>
            <summary>Query</summary>
            <div className={`fs-grid fs-queryOptions${frontendView === "VBS" ? " fs-queryOptions--single" : ""}`}>
                <Choices label="Modalities" options={queryTypeOptions.filter(option => frontendView === "VBS" || !isVbsSearchModality(option.value))}
                    value={queryTypes.filter(value => frontendView === "VBS" || !isVbsSearchModality(value))}
                    onChange={values => setQueryTypes(frontendView === "CASTLE" ? [...values, ...queryTypes.filter(isVbsSearchModality)] : values)}
                    disabledValues={frontendView === "VBS" ? ["prak"] : []}/>
                {frontendView === "CASTLE" && <Choices label="Resource filters" options={resourceOptions} value={resourceFilters} onChange={setResourceFilters}/>}
            </div>
            <p className="fs-note">Use the arrows to reorder. The first enabled modality is the default for new blocks.</p>
            <fieldset className="fs-choices fs-refinement">
                <legend>Refinement</legend>
                <label className="fs-check"><input type="checkbox" name="bayesianRefinementEnabled" checked={frontendView === "CASTLE" && bayesianRefinement} disabled={frontendView === "VBS"} onChange={event => setBayesianRefinement(event.target.checked)}/>Enable Bayesian refinement</label>
                <p className="fs-note">{frontendView === "VBS" ? "Available in CASTLE view." : "Mark results as relevant to refine their ranking with PraK Bayes. Changing this setting clears the current feedback session and applies to new searches."}</p>
            </fieldset>
        </details>
        <details className="fs-section">
            <summary>{frontendView === "CASTLE" ? "People, days and cameras" : "Recognized people"}</summary>
            <p className="fs-note">One value per line, or separate values with commas. Keep spelling and case consistent with the backend.</p>
            <div className="fs-grid">
                {listOptions.filter(option => frontendView === "CASTLE" || option.key === "personNames").map(({key, label}) => <label className="fs-field" key={key}>{label}
                    <textarea name={key} rows={4} defaultValue={base[key].join("\n")}/>
                </label>)}
            </div>
        </details>
        {frontendView === "VBS" && <details className="fs-section" open>
            <summary>VLM reranking</summary>
            <div className="fs-grid">
                <label className="fs-field">Reranking model
                    <select name="vlmModel" defaultValue={base.vlmReranking.model}>
                        {vlmModelOptions.map(model => <option key={model.value} value={model.value}>{model.label}</option>)}
                    </select>
                </label>
                <label className="fs-field">Candidate limit
                    <input type="number" name="vlmCandidateLimit" required min="1" max="1000" step="1" defaultValue={base.vlmReranking.candidateLimit}/>
                </label>
            </div>
        </details>}
        <details className="fs-section" open>
            <summary>Visual deduplication</summary>
            <label className="fs-check"><input type="checkbox" name="dedupEnabled" defaultChecked={base.visualDeduplication.enabled}/>Enable visual deduplication</label>
            <div className="fs-grid">
                <label className="fs-field">Comparison field<input name="dedupField" required defaultValue={base.visualDeduplication.field}/></label>
                {numericOptions.map(({key, label, min, step, ...constraints}) => <label className="fs-field" key={key}>{label}
                    <input type="number" name={key} required min={min} step={step} {...constraints} defaultValue={base.visualDeduplication[key]}/>
                </label>)}
            </div>
        </details>
        <LoggingPanel/>
        {error && <p className="fs-error" role="alert">{error}</p>}
        {notice && <p className="fs-note" role="status">{notice}</p>}
        <div className="fs-footer">
            <button type="button" className="btn" onClick={restore}>Restore JSON defaults</button>
            <div><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="submit" className="btn btn-primary">Save changes</button></div>
        </div>
    </form>;
}
